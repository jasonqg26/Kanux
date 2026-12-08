const { FuzzySuggestModal, Notice, PluginSettingTab, Setting } = require("obsidian");

// Settings tab for board access, members, sync, preferences, and version info.
const {
  LIST_COLORS,
  cleanColor,
  cleanWipLimit,
  createElement,
  isImagePath,
  memberKey,
  normalizeLanguageSetting,
  pickMemberColor,
  t,
  textLine,
} = require("../helpers");
const { TextPromptModal, VaultFolderSuggestModal, buildMemberAvatarElement, confirmAction } = require("../modals");

class VaultImageSuggestModal extends FuzzySuggestModal {
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder(t("settings.imageSuggest.placeholder"));
  }

  getItems() {
    return this.app.vault.getFiles().filter((file) => isImagePath(file.path));
  }

  getItemText(file) {
    return file.path;
  }

  onChooseItem(file) {
    this.onChoose(file);
  }
}

/**
 * Obsidian settings tab for Kanux.
 */
class KanuxSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  redisplayPreservingScroll() {
    const scroller = this.containerEl.closest(".vertical-tab-content-container") || this.containerEl.parentElement || this.containerEl;
    const top = scroller.scrollTop;
    const left = scroller.scrollLeft;
    this.display();
    requestAnimationFrame(() => {
      scroller.scrollTop = top;
      scroller.scrollLeft = left;
    });
  }

  chooseComputerBackground() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp,image/avif,image/x-icon";
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const imagePath = await this.plugin.importAppearanceBackground(file);
        await this.plugin.updateAppearance({
          background: { type: "image", imageSource: "plugin", imagePath, imageFit: "contain" },
        });
        this.redisplayPreservingScroll();
        new Notice(t("settings.background.importedNotice"));
      } catch (error) {
        new Notice(error && error.message ? error.message : t("settings.background.importFailedNotice"));
      }
    }, { once: true });
    input.click();
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("ot-settings");

    new Setting(containerEl).setName("Kanux").setHeading();
    containerEl.createEl("p", {
      text: this.plugin.isSyncDeckEnabled()
        ? t("settings.intro.withSyncDeck")
        : t("settings.intro.withoutSyncDeck"),
    });

    new Setting(containerEl)
      .setName(t("settings.language.name"))
      .setDesc(t("settings.language.desc"))
      .addDropdown((dropdown) => dropdown
        .addOption("auto", t("settings.language.auto"))
        .addOption("en", t("settings.language.en"))
        .addOption("es", t("settings.language.es"))
        .setValue(normalizeLanguageSetting(this.plugin.data && this.plugin.data.language))
        .onChange(async (value) => {
          await this.plugin.setLanguage(value);
          this.redisplayPreservingScroll();
        }));

    // ---- Board ----
    new Setting(containerEl).setName(t("settings.section.board")).setHeading();

    new Setting(containerEl)
      .setName(t("settings.openKanux.name"))
      .setDesc(t("settings.openKanux.desc"))
      .addButton((button) => button.setButtonText(t("settings.openKanux.button")).setCta().onClick(() => this.plugin.activateView()));

    this.renderDefaultBoardsFolderSetting(containerEl);

    new Setting(containerEl)
      .setName(t("settings.seedDefaultLists.name"))
      .setDesc(t("settings.seedDefaultLists.desc"))
      .addToggle((toggle) => toggle
        .setValue(this.plugin.data.seedDefaultLists !== false)
        .onChange(async (value) => {
          this.plugin.data.seedDefaultLists = value;
          await this.plugin.savePluginData();
        }));

    this.renderListTemplatesSetting(containerEl);

    new Setting(containerEl)
      .setName(t("settings.completionSound.name"))
      .setDesc(t("settings.completionSound.desc"))
      .addToggle((toggle) => toggle
        .setValue(this.plugin.data.completionSound !== false)
        .onChange(async (value) => {
          this.plugin.data.completionSound = value;
          await this.plugin.savePluginData();
        }));

    new Setting(containerEl)
      .setName(t("settings.teamMode.name"))
      .setDesc(t("settings.teamMode.desc"))
      .addToggle((toggle) => toggle
        .setValue(this.plugin.isTeamModeEnabled())
        .onChange(async (value) => {
          await this.plugin.setTeamModeEnabled(value);
          this.redisplayPreservingScroll();
        }));

    // Local note discovery is independent from the optional cloud integration.
    new Setting(containerEl)
      .setName(t("settings.reimport.name"))
      .setDesc(t("settings.reimport.desc"))
      .addButton((button) => button
        .setButtonText(t("settings.reimport.button"))
        .onClick(async () => {
          await this.plugin.syncCardsFromFolder();
          this.plugin.refreshViews();
          new Notice(t("settings.reimport.notice"));
        }));

    if (this.plugin.isTeamModeEnabled()) this.renderMembers(containerEl);

    new Setting(containerEl)
      .setName(t("settings.cloudSync.name"))
      .setDesc(t("settings.cloudSync.desc"))
      .addToggle((toggle) => toggle
        .setValue(this.plugin.isSyncDeckEnabled())
        .onChange(async (value) => {
          await this.plugin.setSyncDeckEnabled(value);
          this.redisplayPreservingScroll();
        }));

    if (!this.plugin.isSyncDeckEnabled()) {
      this.renderAbout(containerEl);
      return;
    }

    // ---- Sync & collaboration ----
    new Setting(containerEl).setName(t("settings.section.syncCollaboration")).setHeading();

    const hasSyncDeck = !!this.plugin.getSyncDeckPlugin();
    new Setting(containerEl)
      .setName("Sync Deck")
      .setDesc(hasSyncDeck
        ? t("settings.syncDeck.installedDesc")
        : t("settings.syncDeck.notInstalledDesc"))
      .addButton((button) => button
        .setButtonText(hasSyncDeck ? t("settings.syncDeck.openButton") : t("settings.syncDeck.getButton"))
        .setCta()
        .onClick(() => this.plugin.openSyncDeck()));

    this.renderAbout(containerEl);
  }

  renderListTemplatesSetting(containerEl) {
    new Setting(containerEl)
      .setName(t("settings.listTemplates.name"))
      .setDesc(t("settings.listTemplates.desc"));

    const templates = typeof this.plugin.getListTemplates === "function" ? this.plugin.getListTemplates() : [];
    if (!templates.length) {
      containerEl.append(createElement("p", "ot-settings-members-hint", t("settings.listTemplates.empty")));
      return;
    }

    const listEl = createElement("div", "ot-settings-list-templates");
    templates.forEach((template) => {
      const row = createElement("div", "ot-settings-list-template-row");
      const info = createElement("div", "ot-settings-list-template-info");
      info.append(createElement("span", "ot-settings-list-template-name", template.name));

      const chips = createElement("div", "ot-board-template-preview");
      (template.lists || []).forEach((list, index) => {
        const chip = createElement("span", "ot-board-template-chip");
        const dot = createElement("span", "ot-list-color-dot");
        dot.style.backgroundColor = cleanColor(list && list.color) || LIST_COLORS[index % LIST_COLORS.length];
        chip.append(dot, createElement("span", "", textLine(list && list.title) || t("core.untitledList")));
        const wip = cleanWipLimit(list && list.wipLimit);
        if (wip > 0) chip.append(createElement("span", "ot-board-template-chip-wip", `/${wip}`));
        chips.append(chip);
      });
      info.append(chips);

      const actions = createElement("div", "ot-settings-list-template-actions");
      const renameBtn = createElement("button", "", t("settings.listTemplates.rename"));
      renameBtn.type = "button";
      renameBtn.addEventListener("click", () => {
        new TextPromptModal(
          this.app,
          t("core.listTemplate.renameTitle"),
          t("core.listTemplate.namePlaceholder"),
          template.name,
          async (nextName) => {
            if (await this.plugin.renameListTemplate(template.id, nextName)) {
              this.redisplayPreservingScroll();
            }
          },
        ).open();
      });

      const deleteBtn = createElement("button", "mod-warning ot-settings-list-template-delete", t("settings.listTemplates.delete"));
      deleteBtn.type = "button";
      deleteBtn.addEventListener("click", async () => {
        const confirmed = await confirmAction(
          this.app,
          t("core.listTemplate.deleteTitle"),
          t("core.listTemplate.deleteMessage", { name: template.name }),
        );
        if (!confirmed) return;
        if (await this.plugin.deleteListTemplate(template.id)) {
          this.redisplayPreservingScroll();
        }
      });

      actions.append(renameBtn, deleteBtn);
      row.append(info, actions);
      listEl.append(row);
    });
    containerEl.append(listEl);
  }

  renderDefaultBoardsFolderSetting(containerEl) {
    const currentFolder = this.plugin.getDefaultBoardsFolder();
    let draftFolder = currentFolder;
    const commitFolder = async (value, rerender = false) => {
      const changed = await this.plugin.setDefaultBoardsFolder(value);
      const next = this.plugin.getDefaultBoardsFolder();
      draftFolder = next;
      if (changed) {
        new Notice(next
          ? t("settings.defaultFolder.setNotice", { folder: next })
          : t("settings.defaultFolder.setRootNotice"));
      }
      if (rerender) this.redisplayPreservingScroll();
      return { changed, next };
    };

    const setting = new Setting(containerEl)
      .setName(t("settings.defaultFolder.name"))
      .setDesc(t("settings.defaultFolder.desc"))
      .addText((text) => {
        text
          .setPlaceholder(t("settings.defaultFolder.placeholder"))
          .setValue(currentFolder)
          .onChange((value) => { draftFolder = value; });
        text.inputEl.addEventListener("blur", async (event) => {
          if (event.relatedTarget && setting.settingEl.contains(event.relatedTarget)) return;
          const { changed, next } = await commitFolder(draftFolder, false);
          if (text.getValue() !== next) text.setValue(next);
          if (changed) this.redisplayPreservingScroll();
        });
        text.inputEl.addEventListener("keydown", async (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          const { changed, next } = await commitFolder(draftFolder, false);
          if (text.getValue() !== next) text.setValue(next);
          if (changed) this.redisplayPreservingScroll();
        });
      })
      .addButton((button) => button
        .setButtonText(t("settings.defaultFolder.browse"))
        .onClick(() => {
          new VaultFolderSuggestModal(this.app, async (folderPath) => {
            await commitFolder(folderPath, true);
          }, t("settings.defaultFolder.pickerPlaceholder")).open();
        }));

    if (currentFolder) {
      setting.addButton((button) => button
        .setButtonText(t("settings.defaultFolder.clear"))
        .onClick(async () => {
          await commitFolder("", true);
        }));
    }
  }

  renderMembers(containerEl) {
    new Setting(containerEl).setName(t("settings.section.members")).setHeading();
    this.renderMembersNoteSetting(containerEl);
    this.renderAddMemberForm(containerEl);

    const savedMembers = Array.isArray(this.plugin.data.members) ? this.plugin.data.members : [];
    const savedKeys = new Set(savedMembers.map((member) => memberKey(member)));
    const listEl = createElement("div", "ot-settings-members-list");
    if (savedMembers.length) {
      savedMembers.forEach((member) => listEl.append(this.buildSavedMemberRow(member)));
    } else {
      listEl.append(createElement("p", "ot-settings-members-empty", t("settings.members.empty")));
    }
    containerEl.append(listEl);

    this.renderDiscoveredMembers(containerEl, savedKeys);
    this.renderSyncDeckMembers(containerEl);
  }

  renderMembersNoteSetting(containerEl) {
    const filePath = this.plugin.getMembersFilePath();
    let draftPath = filePath;
    const noteSetting = new Setting(containerEl)
      .setName(t("settings.membersNote.name"))
      .setDesc(t("settings.membersNote.desc"))
      .addText((text) => text
        .setPlaceholder("Kanux Members.md")
        .setValue(filePath)
        .onChange((value) => { draftPath = value; }))
      .addButton((button) => button
        .setButtonText(t("settings.membersNote.savePath"))
        .onClick(async () => {
          const changed = await this.plugin.setMembersFilePath(draftPath);
          if (changed) {
            this.redisplayPreservingScroll();
            new Notice(t("settings.membersNote.pathSetNotice", { path: this.plugin.getMembersFilePath() }));
          }
        }))
      .addButton((button) => button
        .setButtonText(t("settings.membersNote.syncNow"))
        .onClick(async () => {
          const changed = await this.plugin.syncMembersFromVault();
          if (changed) await this.plugin.saveData(this.plugin.data);
          this.plugin.refreshViews();
          this.redisplayPreservingScroll();
          new Notice(changed ? t("settings.membersNote.syncedNotice") : t("settings.membersNote.upToDateNotice"));
        }));

    const existingFile = this.app.vault.getAbstractFileByPath(filePath);
    if (existingFile) {
      noteSetting.addButton((button) => button
        .setButtonText(t("settings.membersNote.openNote"))
        .onClick(() => {
          if (this.app.workspace && typeof this.app.workspace.openLinkText === "function") {
            this.app.workspace.openLinkText(existingFile.path, "");
          }
        }));
    }
  }

  renderAddMemberForm(containerEl) {
    const form = createElement("div", "ot-settings-member-form");
    const nameInput = createElement("input", "ot-settings-member-input");
    nameInput.type = "text";
    nameInput.placeholder = t("settings.memberForm.namePlaceholder");
    nameInput.setAttribute("aria-label", t("settings.memberForm.nameAria"));

    const idInput = createElement("input", "ot-settings-member-input");
    idInput.type = "text";
    idInput.placeholder = t("settings.memberForm.idPlaceholder");
    idInput.setAttribute("aria-label", t("settings.memberForm.idAria"));

    const colorInput = createElement("input", "ot-settings-member-color");
    colorInput.type = "color";
    colorInput.value = pickMemberColor("member");
    colorInput.setAttribute("aria-label", t("settings.memberForm.colorAria"));
    let colorEdited = false;
    colorInput.addEventListener("input", () => { colorEdited = true; });
    nameInput.addEventListener("input", () => {
      if (!colorEdited) colorInput.value = pickMemberColor(idInput.value || nameInput.value || "member");
    });

    let avatarPath = "";
    const avatarBtn = createElement("button", "ot-settings-member-avatar-btn", t("settings.memberForm.avatar"));
    avatarBtn.type = "button";
    avatarBtn.addEventListener("click", () => {
      new VaultImageSuggestModal(this.app, (file) => {
        avatarPath = file.path;
        avatarBtn.textContent = file.name;
        avatarBtn.title = file.path;
      }).open();
    });

    const addBtn = createElement("button", "mod-cta", t("settings.memberForm.add"));
    addBtn.type = "button";
    const submit = async () => {
      const name = textLine(nameInput.value);
      const email = textLine(idInput.value) || name;
      if (!name) {
        new Notice(t("settings.memberForm.enterNameNotice"));
        nameInput.focus();
        return;
      }
      await this.plugin.upsertVaultMember({
        name,
        email,
        color: cleanColor(colorInput.value) || pickMemberColor(email),
        picture: avatarPath,
      });
      this.redisplayPreservingScroll();
    };
    addBtn.addEventListener("click", submit);
    nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); submit(); }
    });

    form.append(nameInput, idInput, colorInput, avatarBtn, addBtn);
    containerEl.append(form);
  }

  buildSavedMemberRow(member) {
    const row = createElement("div", "ot-settings-member-row");
    const preview = buildMemberAvatarElement(this.plugin, member);
    const memberLabel = member.name || member.email;

    const nameInput = createElement("input", "ot-settings-member-input");
    nameInput.type = "text";
    nameInput.value = memberLabel;
    nameInput.setAttribute("aria-label", t("settings.memberRow.nameAria", { member: memberLabel }));

    const idInput = createElement("input", "ot-settings-member-input");
    idInput.type = "text";
    idInput.value = member.email || "";
    idInput.placeholder = t("settings.memberRow.idPlaceholder");
    idInput.setAttribute("aria-label", t("settings.memberRow.idAria", { member: memberLabel }));

    const colorInput = createElement("input", "ot-settings-member-color");
    colorInput.type = "color";
    colorInput.value = cleanColor(member.color) || pickMemberColor(member.email);
    colorInput.setAttribute("aria-label", t("settings.memberRow.colorAria", { member: memberLabel }));

    const previousKey = memberKey(member);
    const saveChanges = async (nextPicture = member.picture || "") => {
      const nextName = textLine(nameInput.value) || member.name || member.email;
      const nextEmail = textLine(idInput.value) || nextName;
      await this.plugin.upsertVaultMember({
        name: nextName,
        email: nextEmail,
        color: cleanColor(colorInput.value) || pickMemberColor(nextEmail),
        picture: nextPicture,
      }, previousKey);
      this.redisplayPreservingScroll();
    };

    nameInput.addEventListener("change", () => saveChanges());
    idInput.addEventListener("change", () => saveChanges());
    colorInput.addEventListener("change", () => saveChanges());

    const avatarBtn = createElement(
      "button",
      "ot-settings-member-avatar-btn",
      member.picture ? t("settings.memberRow.changeAvatar") : t("settings.memberForm.avatar")
    );
    avatarBtn.type = "button";
    if (member.picture) avatarBtn.title = member.picture;
    avatarBtn.addEventListener("click", () => {
      new VaultImageSuggestModal(this.app, (file) => saveChanges(file.path)).open();
    });

    const actions = createElement("div", "ot-settings-member-actions");
    actions.append(colorInput, avatarBtn);

    if (member.picture) {
      const clearBtn = createElement("button", "ot-settings-member-clear-btn", t("settings.memberRow.clear"));
      clearBtn.type = "button";
      clearBtn.addEventListener("click", () => saveChanges(""));
      actions.append(clearBtn);
    }

    const removeBtn = createElement("button", "mod-warning", t("settings.memberRow.remove"));
    removeBtn.type = "button";
    removeBtn.addEventListener("click", async () => {
      await this.plugin.removeVaultMember(previousKey);
      this.redisplayPreservingScroll();
    });
    actions.append(removeBtn);

    row.append(preview, nameInput, idInput, actions);
    return row;
  }

  renderDiscoveredMembers(containerEl, savedKeys) {
    const discovered = this.plugin.collectCardMembers()
      .filter((member) => !savedKeys.has(memberKey(member)));
    if (!discovered.length) return;

    const section = createElement("div", "ot-settings-members-discovered");
    section.append(createElement("p", "ot-settings-members-hint", t("settings.members.discoveredHint")));
    discovered.forEach((member) => {
      const row = createElement("div", "ot-settings-member-row is-discovered");
      const info = createElement("span", "ot-settings-member-discovered-name", member.name || member.email);
      const saveBtn = createElement("button", "", t("settings.members.saveToList"));
      saveBtn.type = "button";
      saveBtn.addEventListener("click", async () => {
        await this.plugin.upsertVaultMember(member);
        this.redisplayPreservingScroll();
      });
      row.append(buildMemberAvatarElement(this.plugin, member), info, saveBtn);
      section.append(row);
    });
    containerEl.append(section);
  }

  renderSyncDeckMembers(containerEl) {
    const syncDeckMembers = typeof this.plugin.getSyncDeckMembers === "function"
      ? this.plugin.getSyncDeckMembers()
      : [];
    if (!syncDeckMembers.length) return;

    const section = createElement("div", "ot-settings-members-syncdeck");
    section.append(createElement("p", "ot-settings-members-hint", t("settings.members.fromSyncDeck")));
    syncDeckMembers.forEach((member) => {
      const row = createElement("div", "ot-settings-member-row is-syncdeck");
      const name = createElement("span", "ot-settings-member-discovered-name", `${member.name || member.email} (${member.email})`);
      const badge = createElement("span", "ot-settings-member-badge", "Sync Deck");
      row.append(buildMemberAvatarElement(this.plugin, member), name, badge);
      section.append(row);
    });
    containerEl.append(section);
  }

  renderAbout(containerEl) {
    // ---- About ----
    new Setting(containerEl).setName(t("settings.section.about")).setHeading();

    new Setting(containerEl)
      .setName(t("settings.about.version"))
      .setDesc(this.plugin.manifest.version || "");
  }
}

module.exports = { KanuxSettingTab };
