const { Modal, Notice, Setting } = require("obsidian");

// Customize: a board's appearance, changed live. Every control ends up as a CSS
// variable or class on the board root; the strip at the top is a slice of the
// board drawn by those same rules, so what it shows is what the board gets.
const {
  CODE_PLACEMENTS,
  CODE_STYLES,
  LIST_COLORS,
  LABEL_COLORS,
  LABEL_PLACEMENTS,
  MAX_VISIBLE_LABELS_LIMIT,
  cardCodeChip,
  cardLabelsElement,
  normalizeLabelLook,
  clone,
  createElement,
  t,
} = require("../helpers");
const { boardAppearanceMethods } = require("../board/board-appearance");
const { choiceGroup } = require("./modal-ui");
const { TextPromptModal, confirmAction } = require("./prompt-modals");
const { VaultBackgroundSuggestModal } = require("./vault-suggest-modals");

// A slider or colour picker fires on every tick of a drag. The preview follows
// every tick; the board and data.json wait until the hand pauses this long.
const COMMIT_DELAY_MS = 140;
const BUILTIN_PRESETS = [
  ["obsidian", "modals.appearance.preset.obsidian"],
  ["trello-dark", "modals.appearance.preset.trelloDark"],
  ["trello-light", "modals.appearance.preset.trelloLight"],
  ["transparent", "modals.appearance.preset.transparent"],
  ["high-contrast", "modals.appearance.preset.highContrast"],
  ["custom", "modals.appearance.preset.custom"],
];
const CODE_STYLE_KEYS = {
  outline: "modals.appearance.codeStyle.outline",
  filled: "modals.appearance.codeStyle.filled",
  soft: "modals.appearance.codeStyle.soft",
  plain: "modals.appearance.codeStyle.plain",
};
const CODE_PLACEMENT_KEYS = {
  inline: "modals.appearance.placement.inline",
  above: "modals.appearance.placement.above",
};
const LABEL_PLACEMENT_KEYS = {
  top: "modals.appearance.placement.top",
  bottom: "modals.appearance.placement.bottom",
};
const PREVIEW_LABELS = [
  { name: "Bug", color: LABEL_COLORS[3] },
  { name: "Frontend", color: LABEL_COLORS[1] },
  { name: "Urgent", color: LABEL_COLORS[8] },
  { name: "Docs", color: LABEL_COLORS[0] },
];
const labelLimitText = (value) => (value > 0 ? String(Math.round(value)) : t("modals.appearance.limitAll"));
// The palette by name, in its order, so a colour dot is announced as more than a hex code.
const COLOR_NAME_KEYS = [
  "modals.appearance.color.slate",
  "modals.appearance.color.blue",
  "modals.appearance.color.green",
  "modals.appearance.color.amber",
  "modals.appearance.color.red",
  "modals.appearance.color.violet",
  "modals.appearance.color.teal",
  "modals.appearance.color.pink",
];
// The style options are drawn as chips; this is the text inside them.
const SAMPLE_CODE = "01";
const PREVIEW_CODE = "BUG-014";
// Where keyboard focus can land inside a settings row.
const FOCUSABLE = "button, input, select, [tabindex]:not([tabindex=\"-1\"])";

const px = (value) => `${Math.round(value)}px`;
const percent = (value) => `${Math.round(value * 100)}%`;
const times = (value) => `${Number(value).toFixed(2)}×`;

/** Merges one level deep, the way the plugin does: a section is an object, the rest is replaced. */
function mergeAppearancePatch(target, patch) {
  Object.entries(patch || {}).forEach(([key, value]) => {
    if (value && typeof value === "object" && !Array.isArray(value)) target[key] = Object.assign({}, target[key] || {}, value);
    else target[key] = value;
  });
  return target;
}

class BoardAppearanceModal extends Modal {
  /**
   * `onClosed` lets whoever opened this on top of their own dialog repaint
   * once the user is done here; the template editor's preview relies on it.
   */
  constructor(app, plugin, boardId, onClosed = null) {
    super(app);
    this.plugin = plugin;
    this.boardId = boardId;
    this.onClosed = onClosed;
    this.bodyEl = null;
    this.previewRoot = null;
    this.presetDropdown = null;
    this.codeStyleGroup = null;
    // Edits not written yet, merged into one patch and committed together.
    this.pendingPatch = null;
    this.commitTimer = null;
  }

  onOpen() {
    this.render(false);
  }

  onClose() {
    this.flushCommit();
    this.contentEl.replaceChildren();
    if (this.onClosed) this.onClosed();
  }

  /** The appearance as the user sees it: what is stored plus what still waits to be written. */
  draftAppearance() {
    const draft = clone(this.plugin.getBoardAppearance(this.boardId));
    return this.plugin.normalizeAppearance(mergeAppearancePatch(draft, this.pendingPatch));
  }

  /**
   * Applies a change. The preview answers at once; the board and data.json
   * follow now or, for a control mid-drag, once the hand pauses.
   */
  update(patch, options = {}) {
    this.pendingPatch = mergeAppearancePatch(this.pendingPatch || {}, patch);
    this.paintPreview(this.draftAppearance());
    if (options.debounce) {
      window.clearTimeout(this.commitTimer);
      this.commitTimer = window.setTimeout(() => { this.commit().catch(console.error); }, COMMIT_DELAY_MS);
      return Promise.resolve();
    }
    return this.commit(options.rerender);
  }

  async commit(rerender = false) {
    window.clearTimeout(this.commitTimer);
    this.commitTimer = null;
    const patch = this.pendingPatch;
    this.pendingPatch = null;
    if (patch) await this.plugin.updateBoardAppearance(this.boardId, patch);
    if (rerender) this.render();
    else this.syncPreset();
  }

  flushCommit() {
    if (this.pendingPatch) this.commit().catch(console.error);
  }

  /** Any edit turns a built-in preset into this board's own; the dropdown says so at once. */
  syncPreset() {
    if (!this.presetDropdown) return;
    const preset = this.plugin.getBoardAppearance(this.boardId).preset;
    if (this.presetDropdown.getValue() !== preset) this.presetDropdown.setValue(preset);
  }

  chooseComputerImage() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp,image/avif,image/x-icon";
    input.style.display = "none";
    document.body.append(input);
    const cleanup = () => input.remove();
    input.addEventListener("cancel", cleanup, { once: true });
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      try {
        if (!file) return;
        const imagePath = await this.plugin.importAppearanceBackground(file);
        await this.update({
          background: { type: "image", imageSource: "plugin", imagePath, imageFit: "original" },
        }, { rerender: true });
        new Notice(t("modals.appearance.imageImported"));
      } catch (error) {
        new Notice(error && error.message
          ? error.message
          : t("modals.appearance.imageImportFailed"));
      } finally {
        cleanup();
      }
    }, { once: true });
    try {
      if (typeof input.showPicker === "function") input.showPicker();
      else input.click();
    } catch (error) {
      input.click();
    }
  }

  render(preserveScroll = true) {
    const board = this.plugin.findBoard(this.boardId);
    if (!board) { this.close(); return; }
    const appearance = this.draftAppearance();
    // A redraw must not cost the user their place: scroll and focus come back.
    const focus = preserveScroll ? this.captureFocus() : null;
    const scrollTop = preserveScroll && this.bodyEl ? this.bodyEl.scrollTop : 0;

    this.contentEl.replaceChildren();
    this.modalEl.addClass("ot-appearance-modal-shell");
    this.contentEl.addClass("ot-appearance-modal");

    const intro = createElement("p", "ot-appearance-modal-intro", t("modals.appearance.intro"));
    this.previewRoot = this.buildPreview(board, appearance);
    this.bodyEl = createElement("div", "ot-appearance-modal-body");
    this.contentEl.append(createElement("h2", "", t("modals.appearance.title", { board: board.name })), intro, this.previewRoot, this.bodyEl, this.buildActions());

    this.renderPreset(appearance);
    this.renderBackground(appearance);
    this.renderCards(appearance);
    this.renderCodes(appearance);
    this.renderColumns(appearance);
    this.renderLayout(appearance);
    this.renderReuse(board);

    if (!preserveScroll) return;
    requestAnimationFrame(() => {
      this.bodyEl.scrollTop = scrollTop;
      this.restoreFocus(focus);
    });
  }

  captureFocus() {
    const active = document.activeElement;
    const row = active && this.contentEl.contains(active) ? active.closest("[data-ot-setting]") : null;
    if (!row) return null;
    return { key: row.dataset.otSetting, index: Array.from(row.querySelectorAll(FOCUSABLE)).indexOf(active) };
  }

  restoreFocus(focus) {
    if (!focus) return;
    const row = this.contentEl.querySelector(`[data-ot-setting="${focus.key}"]`);
    const controls = row ? Array.from(row.querySelectorAll(FOCUSABLE)) : [];
    const target = controls[Math.max(0, focus.index)] || controls[0];
    if (target) target.focus({ preventScroll: true });
  }

  /** A settings row with a stable key, so focus can find it again after a redraw. */
  row(key, name, desc = "") {
    const setting = new Setting(this.bodyEl).setName(name);
    if (desc) setting.setDesc(desc);
    setting.settingEl.dataset.otSetting = key;
    return setting;
  }

  heading(title, intro = "") {
    new Setting(this.bodyEl).setName(title).setHeading();
    if (intro) this.bodyEl.append(createElement("p", "ot-appearance-section-intro", intro));
  }

  /** A slider that says its value: the tooltip alone shows nothing on touch. */
  slider(setting, { min, max, step, value, format, patch }) {
    const readout = createElement("span", "ot-appearance-value", format(value));
    setting.addSlider((slider) => slider.setLimits(min, max, step).setValue(value).setDynamicTooltip()
      .onChange((next) => {
        readout.textContent = format(next);
        this.update(patch(next), { debounce: true });
      }));
    setting.controlEl.prepend(readout);
    return setting;
  }

  /**
   * A slice of the board drawn by the board's own rules: the root's variables
   * and classes, one column, two cards, one wearing a code. Decorative, so it
   * is hidden from assistive tech; the controls below carry the meaning.
   */
  buildPreview(board, appearance) {
    const root = createElement("div", "ot-board-root ot-appearance-preview");
    root.setAttribute("aria-hidden", "true");
    const first = board.lists[0];

    const list = createElement("div", "ot-list ot-appearance-preview-list");
    list.style.setProperty("--ot-list-color", (first && first.color) || "var(--interactive-accent)");
    const title = createElement("div", "ot-appearance-preview-list-title");
    title.append(createElement("span", "ot-mini-card-dot"), createElement("span", "", (first && first.title) || t("core.defaultList.todo")));
    const cards = createElement("div", "ot-appearance-preview-cards");
    cards.append(this.previewCard(PREVIEW_CODE, t("modals.appearance.previewCard1"), PREVIEW_LABELS), this.previewCard("", t("modals.appearance.previewCard2")));
    list.append(title, cards);

    root.append(list);
    this.paintPreview(appearance, root);
    return root;
  }

  previewCard(code, text, labels = []) {
    const card = createElement("div", "ot-card ot-appearance-preview-card");
    if (labels.length > 0) card.dataset.hasPreviewLabels = "1";
    const title = createElement("div", "ot-card-title");
    if (code) title.append(cardCodeChip(code, null));
    title.append(createElement("span", "ot-card-title-text", text));
    card.append(title);
    return card;
  }

  syncPreviewLabels(root, labels) {
    const cards = root.querySelectorAll("[data-has-preview-labels=\"1\"]");
    cards.forEach((card) => {
      const existing = card.querySelector(".ot-card-labels");
      if (existing) existing.remove();
      const next = cardLabelsElement(PREVIEW_LABELS, labels);
      if (labels.placement === "bottom") card.append(next);
      else card.prepend(next);
    });
  }

  paintPreview(appearance, root = this.previewRoot) {
    if (!root) return;
    // The board view's own painters, pointed at the strip instead of a view:
    // the whole mixin, so an image background can reach its own helper, and
    // the plugin, so that helper can resolve the image.
    const view = Object.assign(Object.create(boardAppearanceMethods), { plugin: this.plugin });
    view.applyAppearanceVariables(root, appearance);
    view.applyAppearanceClasses(root, appearance);
    view.applyBoardBackground(root, appearance.background);
    // The chip is rebuilt so style, colour and placement follow the choice.
    root.querySelectorAll(".ot-card-code").forEach((chip) => chip.replaceWith(cardCodeChip(chip.textContent, appearance.codes)));
    this.syncPreviewLabels(root, normalizeLabelLook(appearance && appearance.labels));
    if (this.codeStyleGroup) {
      if (appearance.codes.color) this.codeStyleGroup.style.setProperty("--ot-code-color", appearance.codes.color);
      else this.codeStyleGroup.style.removeProperty("--ot-code-color");
    }
  }

  renderPreset(appearance) {
    this.heading(t("modals.appearance.section.preset"));
    this.row("preset", t("modals.appearance.presetName"), t("modals.appearance.presetDesc"))
      .addDropdown((dropdown) => {
        this.presetDropdown = dropdown;
        BUILTIN_PRESETS.forEach(([value, key]) => dropdown.addOption(value, t(key)));
        dropdown.setValue(appearance.preset).onChange(async (value) => {
          if (value === "custom") {
            await this.update({ preset: "custom" });
            return;
          }
          await this.plugin.applyBoardAppearancePreset(this.boardId, value);
          this.render();
        });
      });
  }

  renderBackground(appearance) {
    const background = appearance.background;
    this.heading(t("modals.appearance.section.background"));
    this.row("background.type", t("modals.appearance.bgType")).addDropdown((dropdown) => dropdown
      .addOption("theme", t("modals.appearance.preset.obsidian"))
      .addOption("solid", t("modals.appearance.bgSolid"))
      .addOption("gradient", t("modals.appearance.bgGradient"))
      .addOption("image", t("modals.appearance.bgImage"))
      .setValue(background.type)
      .onChange((value) => this.update({ background: { type: value } }, { rerender: true })));

    if (background.type === "solid") {
      this.row("background.color", t("modals.appearance.bgColor")).addColorPicker((picker) => picker
        .setValue(background.color)
        .onChange((value) => this.update({ background: { color: value } }, { debounce: true })));
    }
    if (background.type === "gradient") {
      this.row("background.gradientStart", t("modals.appearance.bgGradientStart")).addColorPicker((picker) => picker
        .setValue(background.gradientStart)
        .onChange((value) => this.update({ background: { gradientStart: value } }, { debounce: true })));
      this.row("background.gradientEnd", t("modals.appearance.bgGradientEnd")).addColorPicker((picker) => picker
        .setValue(background.gradientEnd)
        .onChange((value) => this.update({ background: { gradientEnd: value } }, { debounce: true })));
    }
    if (background.type === "image") this.renderBackgroundImage(background);
  }

  renderBackgroundImage(background) {
    const source = background.imageSource === "plugin" ? t("modals.appearance.sourceKanux") : t("modals.appearance.sourceVault");
    const image = this.row("background.image", t("modals.appearance.bgImageName"), background.imagePath
      ? `${source}: ${background.imagePath.split("/").pop()}`
      : t("modals.appearance.bgImageEmpty"))
      .addButton((button) => button.setButtonText(t("modals.appearance.fromVault")).onClick(() => {
        new VaultBackgroundSuggestModal(this.app, (file) => {
          this.update({ background: { imageSource: "vault", imagePath: file.path, imageFit: "original" } }, { rerender: true }).catch(console.error);
        }).open();
      }))
      .addButton((button) => button.setButtonText(t("modals.appearance.fromDevice")).setCta().onClick(() => this.chooseComputerImage()));
    if (background.imagePath) {
      image.addButton((button) => button.setButtonText(t("modals.common.clear")).onClick(() => this.update({ background: { imagePath: "" } }, { rerender: true })));
    }

    this.row("background.imageFit", t("modals.appearance.imageFit"), t("modals.appearance.imageFitDesc"))
      .addDropdown((dropdown) => dropdown
        .addOption("original", t("modals.appearance.fitOriginal"))
        .addOption("cover", t("modals.appearance.fitCover"))
        .addOption("contain", t("modals.appearance.fitContain"))
        .addOption("repeat", t("modals.appearance.fitRepeat"))
        .setValue(background.imageFit)
        .onChange((value) => this.update({ background: { imageFit: value } })));
    this.slider(this.row("background.overlayOpacity", t("modals.appearance.imageDarkening"), t("modals.appearance.imageDarkeningDesc")), {
      min: 0, max: 0.85, step: 0.05, value: background.overlayOpacity, format: percent,
      patch: (value) => ({ background: { overlayOpacity: value } }),
    });
  }

  renderCards(appearance) {
    const cards = appearance.cards;
    this.heading(t("modals.appearance.section.cards"));
    this.row("cards.useTheme", t("modals.appearance.cardsUseTheme"), cards.useTheme
      ? t("modals.appearance.cardsUseThemeOn")
      : t("modals.appearance.cardsUseThemeOff"))
      .addToggle((toggle) => toggle.setValue(cards.useTheme)
        .onChange((value) => this.update({ cards: { useTheme: value } }, { rerender: true })));
    this.row("cards.background", t("modals.appearance.cardColor")).addColorPicker((picker) => picker
      .setValue(cards.background).setDisabled(cards.useTheme)
      .onChange((value) => this.update({ cards: { background: value } }, { debounce: true })));
    this.row("cards.hoverBackground", t("modals.appearance.hoverColor"), t("modals.appearance.hoverColorDesc")).addColorPicker((picker) => picker
      .setValue(cards.hoverBackground).setDisabled(cards.useTheme)
      .onChange((value) => this.update({ cards: { hoverBackground: value } }, { debounce: true })));
    this.slider(this.row("cards.borderRadius", t("modals.appearance.corners")), {
      min: 0, max: 24, step: 1, value: cards.borderRadius, format: px,
      patch: (value) => ({ cards: { borderRadius: value } }),
    });
    this.row("cards.shadow", t("modals.appearance.shadow")).addDropdown((dropdown) => dropdown
      .addOption("none", t("modals.appearance.shadowNone"))
      .addOption("small", t("modals.appearance.shadowSmall"))
      .addOption("medium", t("modals.appearance.shadowMedium"))
      .addOption("large", t("modals.appearance.shadowLarge"))
      .setValue(cards.shadow)
      .onChange((value) => this.update({ cards: { shadow: value } })));
    this.slider(this.row("cards.verticalGap", t("modals.appearance.cardGap")), {
      min: 0, max: 28, step: 1, value: cards.verticalGap, format: px,
      patch: (value) => ({ cards: { verticalGap: value } }),
    });
    this.slider(this.row("cards.titleSize", t("modals.appearance.titleSize")), {
      min: 12, max: 30, step: 1, value: cards.titleSize, format: px,
      patch: (value) => ({ cards: { titleSize: value } }),
    });
    this.renderCardLabelOptions(appearance.labels);
  }

  renderCardLabelOptions(labels) {
    this.row("labels.displayMode", t("modals.appearance.labelDisplay"), t("modals.appearance.labelDisplayDesc")).addDropdown((dropdown) => dropdown
      .addOption("compact", t("modals.appearance.labelCompact"))
      .addOption("expanded", t("modals.appearance.labelExpanded"))
      .addOption("hover", t("modals.appearance.labelHover"))
      .addOption("card-hover", t("modals.appearance.labelCardHover"))
      .setValue(labels.displayMode)
      .onChange((value) => this.update({ labels: { displayMode: value } })));

    const placement = choiceGroup("ot-segmented ot-appearance-choice", t("modals.appearance.labelPosition"), LABEL_PLACEMENTS.map((value) => ({
      value,
      label: t(LABEL_PLACEMENT_KEYS[value]),
    })), labels.placement, (value) => this.update({ labels: { placement: value } }));
    this.row("labels.placement", t("modals.appearance.labelPosition"), t("modals.appearance.labelPositionDesc")).controlEl.append(placement);

    this.slider(this.row("labels.maxVisible", t("modals.appearance.labelMax"), t("modals.appearance.labelMaxDesc")), {
      min: 0, max: MAX_VISIBLE_LABELS_LIMIT, step: 1, value: labels.maxVisible, format: labelLimitText,
      patch: (value) => ({ labels: { maxVisible: value } }),
    });
  }

  /**
   * One look for every code chip on the board, so BUG-014 and FEAT-002 read as
   * the same kind of thing. The style options are the chips themselves, and the
   * group carries the chosen colour so every sample follows it.
   */
  renderCodes(appearance) {
    const codes = appearance.codes;
    this.heading(t("modals.appearance.section.codes"), t("modals.appearance.codesIntro"));

    this.codeStyleGroup = choiceGroup("ot-segmented ot-appearance-choice", t("modals.appearance.codeStyle"), CODE_STYLES.map((style) => ({
      value: style,
      label: t(CODE_STYLE_KEYS[style]),
      render: (button) => button.append(cardCodeChip(SAMPLE_CODE, { style })),
    })), codes.style, (style) => this.update({ codes: { style } }));
    if (codes.color) this.codeStyleGroup.style.setProperty("--ot-code-color", codes.color);
    this.row("codes.style", t("modals.appearance.style"), t("modals.appearance.styleDesc")).controlEl.append(this.codeStyleGroup);

    const colors = choiceGroup("ot-code-colors", t("modals.appearance.codeColor"), [
      // The accent dot is painted by the stylesheet, so it has nothing to render.
      { value: "", label: t("modals.appearance.accentColor"), render: () => {} },
      ...LIST_COLORS.map((color, index) => ({
        value: color,
        label: COLOR_NAME_KEYS[index] ? t(COLOR_NAME_KEYS[index]) : color,
        render: (button) => button.style.setProperty("--ot-swatch", color),
      })),
    ], codes.color, (color) => this.update({ codes: { color } }));
    this.row("codes.color", t("modals.appearance.color"), t("modals.appearance.colorDesc")).controlEl.append(colors);

    const placement = choiceGroup("ot-segmented ot-appearance-choice", t("modals.appearance.codePlacement"), CODE_PLACEMENTS.map((value) => ({
      value,
      label: t(CODE_PLACEMENT_KEYS[value]),
    })), codes.placement, (value) => this.update({ codes: { placement: value } }));
    this.row("codes.placement", t("modals.appearance.placement"), t("modals.appearance.placementDesc")).controlEl.append(placement);
  }

  renderColumns(appearance) {
    const lists = appearance.lists;
    this.heading(t("modals.appearance.section.columns"));
    this.row("lists.useTheme", t("modals.appearance.listsUseTheme"), lists.useTheme
      ? t("modals.appearance.listsUseThemeOn")
      : t("modals.appearance.listsUseThemeOff"))
      .addToggle((toggle) => toggle.setValue(lists.useTheme)
        .onChange((value) => this.update({ lists: { useTheme: value } }, { rerender: true })));
    this.row("lists.background", t("modals.appearance.columnColor")).addColorPicker((picker) => picker
      .setValue(lists.background).setDisabled(lists.useTheme)
      .onChange((value) => this.update({ lists: { background: value } }, { debounce: true })));
    this.slider(this.row("lists.borderRadius", t("modals.appearance.corners")), {
      min: 0, max: 24, step: 1, value: lists.borderRadius, format: px,
      patch: (value) => ({ lists: { borderRadius: value } }),
    });
    this.slider(this.row("lists.columnGap", t("modals.appearance.columnGap")), {
      min: 0, max: 40, step: 1, value: lists.columnGap, format: px,
      patch: (value) => ({ lists: { columnGap: value } }),
    });
    this.slider(this.row("lists.topBorderWidth", t("modals.appearance.topBorder"), t("modals.appearance.topBorderDesc")), {
      min: 0, max: 12, step: 1, value: lists.topBorderWidth, format: px,
      patch: (value) => ({ lists: { topBorderWidth: value } }),
    });
    this.row("lists.showColorDot", t("modals.appearance.showColorDot"), t("modals.appearance.showColorDotDesc")).addToggle((toggle) => toggle
      .setValue(lists.showColorDot)
      .onChange((value) => this.update({ lists: { showColorDot: value } })));
  }

  renderLayout(appearance) {
    this.heading(t("modals.appearance.section.layout"));
    this.row("colorScheme", t("modals.appearance.contentContrast"), t("modals.appearance.contentContrastDesc")).addDropdown((dropdown) => dropdown
      .addOption("theme", t("modals.appearance.contrastTheme"))
      .addOption("dark", t("modals.appearance.contrastDark"))
      .addOption("light", t("modals.appearance.contrastLight"))
      .setValue(appearance.colorScheme)
      .onChange((value) => this.update({ colorScheme: value })));
    this.row("density", t("modals.appearance.density"), t("modals.appearance.densityDesc")).addDropdown((dropdown) => dropdown
      .addOption("compact", t("modals.appearance.densityCompact"))
      .addOption("normal", t("modals.appearance.densityNormal"))
      .addOption("comfortable", t("modals.appearance.densityComfortable"))
      .setValue(appearance.density)
      .onChange((value) => this.update({ density: value })));
    this.slider(this.row("fontScale", t("modals.appearance.textScale")), {
      min: 0.85, max: 1.4, step: 0.05, value: appearance.fontScale, format: times,
      patch: (value) => ({ fontScale: value }),
    });
    this.row("motion.enabled", t("modals.appearance.animations"), t("modals.appearance.animationsDesc")).addToggle((toggle) => toggle
      .setValue(appearance.motion.enabled)
      .onChange((value) => this.update({ motion: { enabled: value } })));
  }

  /** Saving, applying and copying whole looks: the rare actions, kept at the end. */
  renderReuse(board) {
    this.heading(t("modals.appearance.section.reuse"));
    const presets = this.plugin.getAppearancePresets();
    let selectedPresetId = presets[0] ? presets[0].id : "";
    const saved = this.row("presets", t("modals.appearance.savedPresets"), presets.length
      ? t("modals.appearance.savedPresetsSome")
      : t("modals.appearance.savedPresetsNone"));
    if (presets.length) {
      saved.addDropdown((dropdown) => {
        presets.forEach((preset) => dropdown.addOption(preset.id, preset.name));
        dropdown.setValue(selectedPresetId).onChange((value) => { selectedPresetId = value; });
      });
      saved.addButton((button) => button.setButtonText(t("modals.common.apply")).onClick(async () => {
        const preset = presets.find((item) => item.id === selectedPresetId);
        if (!preset) return;
        if (!await this.confirmReplace(t("modals.appearance.applyPresetQuestion", { name: preset.name }))) return;
        await this.plugin.applyCustomAppearancePreset(this.boardId, preset.id);
        this.render();
      }));
      saved.addButton((button) => button.setButtonText(t("modals.common.delete")).setWarning().onClick(async () => {
        const preset = presets.find((item) => item.id === selectedPresetId);
        if (!preset) return;
        const confirmed = await confirmAction(this.app, t("modals.appearance.deletePresetTitle"), t("modals.appearance.deletePresetMessage", { name: preset.name }));
        if (!confirmed) return;
        await this.plugin.deleteAppearancePreset(preset.id);
        this.render();
      }));
    }
    saved.addButton((button) => button.setButtonText(t("modals.appearance.saveAsPreset")).onClick(() => {
      new TextPromptModal(this.app, t("modals.appearance.savePresetTitle"), t("modals.appearance.savePresetPlaceholder"), "", async (name) => {
        const preset = await this.plugin.saveAppearancePreset(name, this.plugin.getBoardAppearance(this.boardId));
        if (!preset) return;
        new Notice(t("modals.appearance.presetSavedNotice", { name: preset.name }));
        this.render();
      }).open();
    }));

    const others = this.plugin.data.boards.filter((item) => item.id !== board.id);
    let sourceBoardId = others[0] ? others[0].id : "";
    const copy = this.row("copy", t("modals.appearance.copyFromBoard"), others.length
      ? t("modals.appearance.copyFromBoardSome")
      : t("modals.appearance.copyFromBoardNone"));
    if (!others.length) return;
    copy.addDropdown((dropdown) => {
      others.forEach((item) => dropdown.addOption(item.id, item.name));
      dropdown.setValue(sourceBoardId).onChange((value) => { sourceBoardId = value; });
    });
    copy.addButton((button) => button.setButtonText(t("modals.appearance.copyButton")).onClick(async () => {
      const source = others.find((item) => item.id === sourceBoardId);
      if (!source) return;
      if (!await this.confirmReplace(t("modals.appearance.copyQuestion", { name: source.name }))) return;
      await this.plugin.copyBoardAppearance(this.boardId, source.id);
      this.render();
    }));
  }

  /** Replacing a look is one click and has no undo, so it asks first. */
  confirmReplace(question) {
    return confirmAction(this.app, t("modals.appearance.replaceTitle"), t("modals.appearance.replaceMessage", { question }), {
      confirmText: t("modals.common.replace"),
      confirmIcon: "palette",
      warning: "",
    });
  }

  buildActions() {
    const actions = createElement("div", "ot-modal-actions");
    // Keyed like a settings row, so focus comes back to Reset after it redraws.
    actions.dataset.otSetting = "actions";
    const reset = createElement("button", "mod-warning", t("modals.appearance.resetBoard"));
    const done = createElement("button", "mod-cta", t("modals.common.done"));
    reset.type = "button";
    done.type = "button";
    reset.addEventListener("click", async () => {
      const confirmed = await confirmAction(this.app, t("modals.appearance.resetBoard"), t("modals.appearance.resetMessage"), {
        confirmText: t("modals.common.reset"),
        confirmIcon: "rotate-ccw",
      });
      if (!confirmed) return;
      await this.plugin.applyBoardAppearancePreset(this.boardId, "obsidian");
      this.render();
    });
    done.addEventListener("click", () => this.close());
    actions.append(reset, done);
    return actions;
  }
}

module.exports = {
  BoardAppearanceModal,
};
