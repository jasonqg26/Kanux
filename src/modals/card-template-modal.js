const { Menu, Modal, Notice } = require("obsidian");

// The card template editor: the shape a repeated kind of card starts from.
// It wears the card modal's own chrome — document header, main column beside a
// sidebar, sticky actions — because what you are filling in *is* a card, and
// two layouts for the same content would only make you learn it twice.
const {
  CODE_SEPARATORS,
  LIST_COLORS,
  MAX_NUMBER_PAD,
  addButtonIcon,
  cardCodeChip,
  cleanColor,
  clone,
  createElement,
  formatCardCode,
  iconButton,
  memberKey,
  t,
  textButton,
  textLine,
} = require("../helpers");
const { BoardAppearanceModal } = require("./board-appearance-modal");
const { LabelPickerModal } = require("./label-picker-modal");
const { ListColorModal } = require("./list-color-modal");
const {
  buildMemberAvatarElement,
  closeMemberPickerPopover,
  openKanuxMembersSettings,
  openMemberPickerPopover,
} = require("./member-picker-popover");
const { confirmAction } = require("./prompt-modals");

const DEFAULT_PAD = 3;

class CardTemplateModal extends Modal {
  constructor(app, plugin, board, onSaved = null) {
    super(app);
    this.plugin = plugin;
    this.board = board;
    this.onSaved = onSaved;
    this.saving = false;
    this.template = {
      title: "",
      listId: (board.lists[0] && board.lists[0].id) || "",
      labels: [],
      assignees: [],
      details: "",
      checklists: [],
      numbering: null,
    };
    // Kept aside from the template so switching numbering off and back on does
    // not throw away the prefix that was already typed.
    this.numberingDraft = { prefix: "", separator: "dash", next: 1, pad: DEFAULT_PAD };
    this.globalLabels = clone(plugin.data.labels || []);
  }

  onOpen() {
    this.modalEl.addClass("ot-card-modal-shell");
    this.contentEl.addClass("ot-card-modal");
    this.contentEl.addClass("ot-template-modal");

    const main = createElement("main", "ot-card-modal-main");
    main.append(this.buildDetailsField(), this.buildChecklistsField());

    const teamMode = !this.plugin || typeof this.plugin.isTeamModeEnabled !== "function" || this.plugin.isTeamModeEnabled();
    const sidebar = createElement("aside", "ot-card-modal-sidebar");
    sidebar.append(
      this.buildLabelsField(),
      ...(teamMode ? [this.buildMembersField()] : []),
      this.buildNumberingField()
    );

    const body = createElement("div", "ot-card-modal-body");
    body.append(main, sidebar);

    this.contentEl.replaceChildren(this.buildHeader(), body, this.buildActions());

    // Escape takes the same path as Cancel: a form with typing in it should not
    // vanish on a stray keypress. Guarded because the modal still has to build
    // where `scope` is absent (the test harness stubs Modal out).
    if (this.scope) {
      this.scope.register([], "Escape", () => {
        this.requestClose();
        return false;
      });
    }

    requestAnimationFrame(() => this.titleInput.focus());
  }

  onClose() {
    closeMemberPickerPopover();
    this.contentEl.replaceChildren();
  }

  /** Title, then where its cards land — the card modal's own header, editable. */
  buildHeader() {
    const header = createElement("header", "ot-card-modal-header");

    this.titleInput = createElement("input", "ot-title-input");
    this.titleInput.type = "text";
    this.titleInput.placeholder = t("modals.template.titlePlaceholder");
    this.titleInput.value = this.template.title;
    this.titleInput.setAttribute("aria-label", t("modals.template.titleAria"));
    this.titleInput.addEventListener("input", () => {
      this.template.title = this.titleInput.value;
      this.clearError();
      this.paintNumberPreview();
    });

    this.errorEl = createElement("p", "ot-template-error");
    this.errorEl.setAttribute("aria-live", "polite");
    this.errorEl.hidden = true;

    header.append(this.titleInput, this.errorEl, this.buildLocation());
    return header;
  }

  /**
   * The destination list sits where the card modal prints the card's own
   * location, so the header answers the same question in both: where is this.
   */
  buildLocation() {
    const location = createElement("div", "ot-card-modal-location");
    const pill = createElement("button", "ot-card-modal-location-pill ot-template-list");
    pill.type = "button";
    pill.setAttribute("aria-haspopup", "true");

    const paint = () => {
      const list = this.plugin.findList(this.template.listId, this.board);
      const dot = createElement("span", "ot-mini-card-dot");
      if (list && list.color) dot.style.setProperty("--ot-mini-card-color", list.color);
      const name = (list && list.title) || t("modals.template.chooseList");
      pill.replaceChildren(dot, createElement("span", "", name));
      pill.setAttribute("aria-label", t("modals.template.destinationListAria", { name }));
    };

    pill.addEventListener("click", (event) => {
      const menu = new Menu();
      this.board.lists.forEach((list) => {
        menu.addItem((item) => item
          .setTitle(list.title)
          .setChecked(list.id === this.template.listId)
          .onClick(() => {
            this.template.listId = list.id;
            paint();
          }));
      });
      const rect = event.currentTarget.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
    });

    paint();
    location.append(pill, createElement("span", "ot-card-modal-location-sep", "·"), createElement("span", "", this.board.name));
    return location;
  }

  buildLabelsField() {
    const field = createElement("div", "ot-field ot-label-editor");
    field.append(createElement("span", "", t("modals.template.labels")));
    const pills = createElement("div", "ot-selected-labels");

    const paint = () => {
      pills.replaceChildren();
      this.template.labels.forEach((label, index) => {
        const pill = createElement("button", "ot-large-label-pill", label.name);
        pill.type = "button";
        pill.style.backgroundColor = label.color;
        pill.title = t("modals.template.removeLabel");
        pill.setAttribute("aria-label", t("modals.template.removeLabelAria", { name: label.name }));
        pill.addEventListener("click", () => {
          this.template.labels.splice(index, 1);
          paint();
        });
        pills.append(pill);
      });
      const add = iconButton("plus", t("modals.template.chooseLabels"), () => {
        new LabelPickerModal(this.app, this.globalLabels, this.template.labels, (labels, selected) => {
          this.globalLabels = labels;
          this.template.labels = selected;
          paint();
        }).open();
      });
      add.classList.add("ot-label-add-button");
      pills.append(add);
    };

    paint();
    field.append(pills);
    return field;
  }

  buildMembersField() {
    const field = createElement("div", "ot-field");
    field.append(createElement("span", "", t("modals.template.members")));
    const row = createElement("div", "ot-assignee-row");

    const paint = () => {
      row.replaceChildren();
      this.template.assignees.forEach((member, index) => {
        const chip = createElement("span", "ot-assignee-chip");
        const remove = iconButton("x", t("modals.template.removeMember", { name: member.name || member.email }), () => {
          this.template.assignees.splice(index, 1);
          paint();
        });
        remove.classList.add("ot-assignee-remove");
        chip.append(this.memberAvatar(member), createElement("span", "ot-assignee-name", member.name || member.email), remove);
        row.append(chip);
      });
      const add = iconButton("plus", t("modals.template.assignMember"), (event) => this.showMemberMenu(event, paint));
      add.classList.add("ot-assignee-add");
      row.append(add);
    };

    paint();
    field.append(row);
    return field;
  }

  /**
   * A running code — BUG-014 — stamped on the front of every card this template
   * makes, so a card can be named out loud. The switch reveals the code's parts
   * and the card it goes on next, drawn the way this board draws every chip:
   * the look is the board's choice, made in Customize, not the template's.
   */
  buildNumberingField() {
    const field = createElement("div", "ot-field ot-template-numbering");

    const toggle = createElement("input", "");
    toggle.type = "checkbox";
    toggle.name = "numbering";
    toggle.checked = !!this.template.numbering;
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", t("modals.template.numberEachCardAria"));
    const switchEl = createElement("span", "ot-switch");
    switchEl.append(toggle, createElement("span", "ot-switch-track"));

    // The heading is the switch's label, so the whole row toggles.
    const head = createElement("label", "ot-field-row ot-template-numbering-head");
    head.append(createElement("span", "", t("modals.template.numbering")), switchEl);

    // Built once: the caption row carries the way to Customize, and a repaint
    // must neither destroy that button nor re-announce it. Only the name line
    // is live, and it reads as one phrase.
    const caption = createElement("div", "ot-template-number-caption-row");
    const customize = iconButton("palette", t("modals.template.customizeChip"), () => this.openCustomize());
    customize.classList.add("ot-template-customize");
    caption.append(createElement("span", "ot-template-number-caption", t("modals.template.nextCard")), customize);
    this.numberNameEl = createElement("div", "ot-template-number-name");
    this.numberNameEl.setAttribute("aria-live", "polite");
    this.numberNameEl.setAttribute("aria-atomic", "true");
    this.previewEl = createElement("div", "ot-template-number-preview");
    this.previewEl.append(caption, this.numberNameEl);

    const body = createElement("div", "ot-template-numbering-body");
    body.append(this.previewEl, this.buildCodeParts(), createElement("span", "ot-template-hint", t("modals.template.numberHint")));

    const paint = () => {
      const on = toggle.checked;
      this.template.numbering = on ? { ...this.numberingDraft } : null;
      body.hidden = !on;
      this.paintNumberPreview();
    };

    toggle.addEventListener("change", paint);
    paint();

    field.append(head, body);
    return field;
  }

  /** Prefix beside its separator, then the next number beside its digits: the code, in parts. */
  buildCodeParts() {
    const boxes = createElement("div", "ot-template-number-boxes");
    boxes.append(
      this.buildNumberBox(t("modals.template.prefix"), "prefix"),
      this.buildChoiceBox(t("modals.template.separator"), "separator", CODE_SEPARATORS.map((separator) => ({
        value: separator.id,
        text: separator.char || t("numbering.sep.none"),
        label: separator.label,
      }))),
      this.buildNumberBox(t("modals.template.nextNumber"), "next"),
      this.buildChoiceBox(t("modals.template.digits"), "pad", Array.from({ length: MAX_NUMBER_PAD }, (_, index) => ({
        value: String(index + 1),
        text: String(index + 1),
      }))),
    );
    return boxes;
  }

  buildNumberBox(label, key) {
    const wrap = createElement("label", "ot-template-number-box");
    const input = createElement("input", "");
    input.name = key;
    input.autocomplete = "off";
    if (key === "prefix") {
      input.type = "text";
      input.placeholder = "BUG";
      input.spellcheck = false;
      input.autocapitalize = "characters";
    } else {
      input.type = "number";
      input.inputMode = "numeric";
      input.min = "0";
    }
    input.value = String(this.numberingDraft[key]);
    input.addEventListener("input", () => {
      this.updateNumbering({ [key]: key === "prefix" ? input.value : Number(input.value) });
    });

    wrap.append(createElement("span", "", label), input);
    return wrap;
  }

  /** A closed list of values — separators, digit counts — as a native select. */
  buildChoiceBox(label, key, choices) {
    const wrap = createElement("label", "ot-template-number-box");
    const select = createElement("select", "dropdown");
    select.name = key;
    choices.forEach((choice) => {
      const option = createElement("option", "", choice.text);
      option.value = choice.value;
      if (choice.label) option.setAttribute("aria-label", choice.label);
      select.append(option);
    });
    select.value = String(this.numberingDraft[key]);
    select.addEventListener("change", () => {
      this.updateNumbering({ [key]: key === "pad" ? Number(select.value) : select.value });
    });

    wrap.append(createElement("span", "", label), select);
    return wrap;
  }

  updateNumbering(patch) {
    Object.assign(this.numberingDraft, patch);
    if (this.template.numbering) this.template.numbering = { ...this.numberingDraft };
    this.paintNumberPreview();
  }

  paintNumberPreview() {
    if (!this.numberNameEl) return;
    const code = formatCardCode(this.template.numbering);
    if (!code) {
      this.numberNameEl.replaceChildren();
      return;
    }
    // Shown the way the card will wear it: the code beside the name, in the same
    // chip the board uses — never inside the title, which a rename would take.
    this.numberNameEl.replaceChildren(
      cardCodeChip(code, this.plugin.getBoardAppearance(this.board.id).codes),
      createElement("span", "", this.template.title || t("core.untitledCard")),
    );
  }

  /** The board's appearance, opened on top; the preview follows whatever was chosen there. */
  openCustomize() {
    new BoardAppearanceModal(this.app, this.plugin, this.board.id, () => this.paintNumberPreview()).open();
  }

  memberAvatar(member) {
    return buildMemberAvatarElement(this.plugin, member);
  }

  showMemberMenu(event, paint) {
    openMemberPickerPopover({
      anchor: event.currentTarget,
      plugin: this.plugin,
      getSelected: () => this.template.assignees || [],
      multiSelect: true,
      onToggle: (member) => {
        const key = memberKey(member);
        const chosen = this.template.assignees.some((assignee) => memberKey(assignee) === key);
        this.template.assignees = chosen
          ? this.template.assignees.filter((assignee) => memberKey(assignee) !== key)
          : [...this.template.assignees, { email: member.email, name: member.name, color: member.color }];
        paint();
      },
      onCreateMember: async (name) => {
        const created = await this.plugin.ensureLocalMember({ name });
        if (!created) return;
        const key = memberKey(created);
        if (!this.template.assignees.some((assignee) => memberKey(assignee) === key)) {
          this.template.assignees = [...this.template.assignees, { email: created.email, name: created.name, color: created.color }];
          paint();
        }
      },
      onManageMembers: () => {
        this.close();
        openKanuxMembersSettings(this.app, this.plugin);
      },
    });
  }

  buildDetailsField() {
    const field = createElement("div", "ot-field");
    field.append(createElement("span", "", t("modals.template.description")));
    const input = createElement("textarea", "ot-textarea ot-template-details");
    input.rows = 6;
    input.placeholder = t("modals.template.descriptionPlaceholder");
    input.value = this.template.details;
    input.setAttribute("aria-label", t("modals.template.description"));
    input.addEventListener("input", () => { this.template.details = input.value; });
    field.append(input, createElement("span", "ot-template-hint", t("modals.template.blankHint")));
    return field;
  }

  buildChecklistsField() {
    const field = createElement("div", "ot-field");
    const header = createElement("div", "ot-field-row");
    const groups = createElement("div", "ot-template-checklists");

    const paint = () => {
      groups.replaceChildren();
      if (!this.template.checklists.length) groups.append(createElement("span", "ot-empty-text", t("modals.template.noChecklists")));
      this.template.checklists.forEach((group, index) => groups.append(this.buildChecklistGroup(group, index, paint)));
    };

    const add = iconButton("plus", t("modals.template.addChecklist"), () => {
      this.template.checklists.push({
        title: t("modals.template.checklistDefault", { index: this.template.checklists.length + 1 }),
        color: LIST_COLORS[this.template.checklists.length % LIST_COLORS.length],
        description: "",
        dependencies: [],
        items: [],
      });
      paint();
    });
    add.classList.add("ot-dependency-add");
    header.append(createElement("span", "", t("modals.template.checklists")), add);

    paint();
    field.append(header, groups);
    return field;
  }

  // Groups keep the order they were added in; that order is what the created
  // card gets, so moving one is done by removing and adding it again.
  buildChecklistGroup(group, index, repaintGroups) {
    const section = createElement("div", "ot-template-checklist");
    section.style.setProperty("--ot-checklist-color", group.color);

    const header = createElement("div", "ot-checklist-header");
    const name = createElement("input", "ot-checklist-name");
    name.type = "text";
    name.value = group.title;
    name.setAttribute("aria-label", t("modals.template.checklistNameAria"));
    name.addEventListener("input", () => { group.title = name.value; });

    const color = createElement("button", "ot-checklist-color");
    color.type = "button";
    color.title = t("modals.template.chooseChecklistColor");
    color.setAttribute("aria-label", t("modals.template.chooseChecklistColor"));
    color.style.backgroundColor = group.color;
    color.addEventListener("click", () => {
      new ListColorModal(this.app, group.title || t("modals.listColor.kindChecklist"), group.color, (picked) => {
        group.color = cleanColor(picked) || group.color;
        repaintGroups();
      }, t("modals.listColor.kindChecklist")).open();
    });

    const remove = iconButton("trash", t("modals.template.removeChecklist"), () => {
      this.template.checklists.splice(index, 1);
      repaintGroups();
    });
    remove.classList.add("ot-checklist-delete");

    header.append(name, color, remove);
    section.append(header, this.buildChecklistItems(group));
    return section;
  }

  buildChecklistItems(group) {
    const wrap = createElement("div", "ot-template-items");

    const paint = () => {
      wrap.replaceChildren();
      group.items.forEach((item, index) => {
        const row = createElement("div", "ot-template-item");
        const input = createElement("input", "ot-input");
        input.type = "text";
        input.placeholder = t("modals.template.checklistItemPlaceholder");
        input.value = item.text;
        input.setAttribute("aria-label", t("modals.template.checklistItemPlaceholder"));
        input.addEventListener("input", () => { item.text = input.value; });
        const remove = iconButton("x", t("modals.template.removeItem"), () => {
          group.items.splice(index, 1);
          paint();
        });
        row.append(input, remove);
        wrap.append(row);
      });
      wrap.append(textButton("plus", t("modals.template.addItem"), () => {
        group.items.push({ text: "", done: false, filePath: "", assignee: null });
        paint();
        const inputs = wrap.querySelectorAll("input");
        if (inputs.length) inputs[inputs.length - 1].focus();
      }));
    };

    paint();
    return wrap;
  }

  buildActions() {
    const actions = createElement("div", "ot-modal-actions");
    const cancel = createElement("button", "", t("modals.common.cancel"));
    const save = createElement("button", "mod-cta ot-save-button", t("modals.template.createTemplate"));
    cancel.type = "button";
    save.type = "button";
    addButtonIcon(cancel, "x");
    addButtonIcon(save, "check");
    cancel.addEventListener("click", () => this.requestClose());
    save.addEventListener("click", () => this.submit(save).catch(console.error));
    actions.append(cancel, save);
    return actions;
  }

  /** Anything filled in is worth a question before it is dropped. */
  isDirty() {
    const template = this.template;
    return !!(textLine(template.title)
      || template.labels.length
      || template.assignees.length
      || String(template.details).trim()
      || template.checklists.length
      || template.numbering);
  }

  requestClose() {
    if (!this.isDirty()) {
      this.close();
      return;
    }
    confirmAction(this.app, t("modals.template.discardTitle"), t("modals.template.discardMessage"), {
      confirmText: t("modals.template.discardConfirm"),
      confirmIcon: "trash-2",
      warning: "",
    }).then((discard) => {
      if (discard) this.close();
    }).catch(console.error);
  }

  showError(message) {
    this.errorEl.textContent = message;
    this.errorEl.hidden = false;
    this.titleInput.setAttribute("aria-invalid", "true");
    this.titleInput.classList.add("is-invalid");
    this.titleInput.focus();
  }

  clearError() {
    if (this.errorEl.hidden) return;
    this.errorEl.hidden = true;
    this.titleInput.removeAttribute("aria-invalid");
    this.titleInput.classList.remove("is-invalid");
  }

  async submit(button) {
    if (this.saving) return;
    const title = textLine(this.template.title);
    if (!title) {
      this.showError(t("modals.template.missingTitleError"));
      return;
    }

    this.saving = true;
    button.disabled = true;
    try {
      // Empty groups and empty items are dropped on the way out, so a checklist
      // started and abandoned does not reach every card made from this.
      await this.plugin.saveCardTemplate(this.board, {
        ...this.template,
        title,
        checklists: this.template.checklists.filter((group) => textLine(group.title) || group.items.length),
      });
      new Notice(t("modals.template.createdNotice", { title }));
      this.close();
      if (this.onSaved) this.onSaved();
    } catch (error) {
      console.error(error);
      new Notice(t("modals.template.createFailedNotice"));
      this.saving = false;
      button.disabled = false;
    }
  }
}

module.exports = { CardTemplateModal };
