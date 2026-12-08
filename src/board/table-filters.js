const { setIcon } = require("obsidian");

// Board and table filtering: per-board filter state, the controls row, the
// search/sort predicates, and the shared anchored popover used by the pickers.
const { addButtonIcon, checklistItems, createElement, getLocale, labelKey, matchesDateFilter, memberKey, t } = require("../helpers");
const { buildMemberAvatarElement, closeMemberPickerPopover } = require("../modals");

const tableFilterMethods = {
  getTableState(board) {
    const state = this.tableStates.get(board.id) || {
      query: "",
      listId: "all",
      completion: "all",
      sort: "board",
      labelKeys: [],
      memberKeys: [],
      dateFilter: "all",
      archived: "active",
      boardFiltersOpen: false,
    };
    if (state.listId !== "all" && !board.lists.some((list) => list.id === state.listId)) state.listId = "all";
    if (!Array.isArray(state.labelKeys)) state.labelKeys = [];
    if (!Array.isArray(state.memberKeys)) state.memberKeys = [];
    if (!state.dateFilter) state.dateFilter = "all";
    if (!state.archived) state.archived = "active";
    this.tableStates.set(board.id, state);
    return state;
  },

  isTeamMode() {
    return !this.plugin || typeof this.plugin.isTeamModeEnabled !== "function" || this.plugin.isTeamModeEnabled();
  },

  activeFilterCount(state) {
    if (!state) return 0;
    let count = 0;
    if (state.query && String(state.query).trim()) count += 1;
    if (state.listId && state.listId !== "all") count += 1;
    if (state.completion && state.completion !== "all") count += 1;
    if (state.labelKeys && state.labelKeys.length) count += 1;
    if (this.isTeamMode() && state.memberKeys && state.memberKeys.length) count += 1;
    if (state.dateFilter && state.dateFilter !== "all") count += 1;
    if (state.archived && state.archived !== "active") count += 1;
    return count;
  },

  // Board shows every list as a column, so the list filter only applies to Table.
  boardFilterCount(state) {
    return state ? this.activeFilterCount({ ...state, listId: "all" }) : 0;
  },

  collectTableData(board, state) {
    const rows = [];
    const labelsByKey = new Map();
    const membersByKey = new Map();
    const vaultMembers = typeof this.plugin.getVaultMembers === "function" ? this.plugin.getVaultMembers() : [];
    vaultMembers.forEach((member) => {
      const key = memberKey(member);
      if (key) membersByKey.set(key, member);
    });
    board.lists.forEach((list) => {
      (list.cardIds || []).forEach((cardId) => {
        const card = this.plugin.data.cards[cardId];
        if (!card) return;
        rows.push({ card, list, boardOrder: rows.length });
        (card.labels || []).forEach((label) => labelsByKey.set(labelKey(label), label));
        (card.assignees || []).forEach((assignee) => {
          const key = memberKey(assignee);
          if (key && !membersByKey.has(key)) membersByKey.set(key, assignee);
        });
      });
    });

    const availableLabelKeys = new Set(labelsByKey.keys());
    state.labelKeys = state.labelKeys.filter((key) => availableLabelKeys.has(key));
    const availableLabels = Array.from(labelsByKey.values())
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), getLocale(), { sensitivity: "base" }));

    state.memberKeys = state.memberKeys.filter((key) => key === "__unassigned__" || membersByKey.has(key));
    const availableMembers = Array.from(membersByKey.values())
      .sort((a, b) => String(a.name || a.email || "").localeCompare(String(b.name || b.email || ""), getLocale(), { sensitivity: "base" }));
    return { rows, availableLabels, availableMembers };
  },

  buildTableControls({ board, state, availableLabels, availableMembers = [], onChange, showListAndSort = true }) {
    const element = createElement("div", "ot-table-controls");
    const search = this.buildTableSearch(state.query);
    const completionFilter = this.buildTableSelect(t("filters.completionAria"), [
      { label: t("filters.completionAll"), value: "all" },
      { label: t("filters.completionOpen"), value: "open" },
      { label: t("filters.completionCompleted"), value: "completed" },
    ], state.completion);
    const dateFilter = this.buildTableSelect(t("filters.dueAria"), [
      { label: t("filters.dueAll"), value: "all" },
      { label: t("filters.dueOverdue"), value: "overdue" },
      { label: t("filters.dueToday"), value: "today" },
      { label: t("filters.dueWeek"), value: "week" },
      { label: t("filters.dueNone"), value: "no-date" },
    ], state.dateFilter);
    const archivedFilter = this.buildTableSelect(t("filters.archivedAria"), [
      { label: t("filters.archivedActive"), value: "active" },
      { label: t("filters.archivedOnly"), value: "archived" },
      { label: t("filters.archivedAll"), value: "all" },
    ], state.archived);
    const labelFilter = this.buildTableLabelFilterButton(availableLabels, state, onChange);
    const memberFilter = this.buildTableMemberFilterButton(availableMembers, state, onChange);
    const summary = createElement("span", "ot-table-summary");
    const clear = createElement("button", "ot-text-button ot-button-with-icon ot-table-clear", t("filters.clearFilters"));
    clear.type = "button";
    addButtonIcon(clear, "x");

    const controls = { search: search.input, completionFilter, dateFilter, archivedFilter };
    this.bindTableControl({ control: search.input, eventName: "input", state, stateKey: "query", onChange });
    this.bindTableControl({ control: completionFilter, eventName: "change", state, stateKey: "completion", onChange });
    this.bindTableControl({ control: dateFilter, eventName: "change", state, stateKey: "dateFilter", onChange });
    this.bindTableControl({ control: archivedFilter, eventName: "change", state, stateKey: "archived", onChange });

    element.append(search.element);
    if (showListAndSort) {
      const listFilter = this.buildTableSelect(
        t("filters.listAria"),
        [{ label: t("filters.listAll"), value: "all" }, ...board.lists.map((list) => ({ label: list.title, value: list.id }))],
        state.listId
      );
      this.bindTableControl({ control: listFilter, eventName: "change", state, stateKey: "listId", onChange });
      controls.listFilter = listFilter;
      element.append(listFilter);
    }
    element.append(completionFilter, dateFilter, archivedFilter);
    if (showListAndSort) {
      const sort = this.buildTableSelect(t("filters.sortAria"), [
        { label: t("filters.sortBoard"), value: "board" },
        { label: t("filters.sortTitle"), value: "title" },
        { label: t("filters.sortDue"), value: "due" },
        { label: t("filters.sortUpdated"), value: "updated" },
      ], state.sort);
      this.bindTableControl({ control: sort, eventName: "change", state, stateKey: "sort", onChange });
      controls.sort = sort;
      element.append(sort);
    }
    clear.addEventListener("click", () => this.resetTableFilters(state, controls, onChange));
    element.append(labelFilter.button);
    if (this.isTeamMode()) element.append(memberFilter.button);
    element.append(summary, clear);
    return {
      element,
      summary,
      clear,
      syncLabelFilter: labelFilter.sync,
      syncMemberFilter: memberFilter.sync,
    };
  },

  buildBoardFilterBar(board, onFilterChange) {
    const state = this.getTableState(board);
    const { rows, availableLabels, availableMembers } = this.collectTableData(board, state);
    const bar = createElement("div", "ot-board-filters");
    let controls = null;
    const syncSummary = () => {
      const activeCount = this.boardFilterCount(state);
      const visible = this.filterAndSortTableRows(rows, { ...state, listId: "all", sort: "board" }).length;
      controls.summary.textContent = t("filters.boardSummary", { visible, total: rows.length });
      controls.clear.disabled = activeCount === 0;
      controls.syncLabelFilter();
      controls.syncMemberFilter();
    };
    controls = this.buildTableControls({
      board,
      state,
      availableLabels,
      availableMembers,
      showListAndSort: false,
      onChange: () => {
        syncSummary();
        onFilterChange();
      },
    });
    syncSummary();
    bar.append(controls.element);
    return bar;
  },

  buildTableSearch(value) {
    const element = createElement("label", "ot-table-search");
    const icon = createElement("span", "ot-table-search-icon");
    try { setIcon(icon, "search"); } catch (error) { icon.textContent = ""; }
    const input = createElement("input", "ot-table-search-input");
    input.type = "search";
    input.placeholder = t("filters.searchPlaceholder");
    input.value = value;
    element.append(icon, input);
    return { element, input };
  },

  buildTableSelect(ariaLabel, options, value) {
    const select = createElement("select", "ot-table-filter");
    select.setAttribute("aria-label", ariaLabel);
    options.forEach((option) => select.append(new Option(option.label, option.value)));
    select.value = value;
    return select;
  },

  buildFilterBadgeButton({ icon, label, title, getCount, disabled, onOpen }) {
    const button = createElement("button", "ot-text-button ot-button-with-icon ot-table-label-filter");
    button.type = "button";
    button.title = title;
    button.disabled = !!disabled;
    addButtonIcon(button, icon);
    const countElement = createElement("span", "ot-table-label-filter-count");
    button.append(createElement("span", "", label), countElement);
    const sync = () => {
      const count = getCount();
      button.classList.toggle("is-active", count > 0);
      countElement.textContent = count ? String(count) : "";
      countElement.hidden = !count;
      button.setAttribute("aria-expanded", this._tablePopoverAnchor === button ? "true" : "false");
    };
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onOpen(button, sync);
    });
    sync();
    return { button, sync };
  },

  buildTableLabelFilterButton(availableLabels, state, onChange) {
    return this.buildFilterBadgeButton({
      icon: "tags",
      label: t("filters.labelsButton"),
      title: t("filters.labelsTitle"),
      getCount: () => state.labelKeys.length,
      disabled: !availableLabels.length,
      onOpen: (button, sync) => {
        this.openTableLabelFilter({ anchor: button, availableLabels, state, onChange });
        sync();
      },
    });
  },

  buildTableMemberFilterButton(availableMembers, state, onChange) {
    return this.buildFilterBadgeButton({
      icon: "users",
      label: t("filters.membersButton"),
      title: t("filters.membersTitle"),
      getCount: () => (state.memberKeys ? state.memberKeys.length : 0),
      disabled: false,
      onOpen: (button, sync) => {
        this.openTableMemberFilter({ anchor: button, availableMembers, state, onChange });
        sync();
      },
    });
  },

  bindTableControl({ control, eventName, state, stateKey, onChange }) {
    control.addEventListener(eventName, () => {
      state[stateKey] = control.value;
      onChange();
    });
  },

  resetTableFilters(state, controls, onChange) {
    Object.assign(state, {
      query: "",
      listId: "all",
      completion: "all",
      sort: "board",
      labelKeys: [],
      memberKeys: [],
      dateFilter: "all",
      archived: "active",
    });
    controls.search.value = "";
    if (controls.listFilter) controls.listFilter.value = "all";
    controls.completionFilter.value = "all";
    if (controls.dateFilter) controls.dateFilter.value = "all";
    if (controls.archivedFilter) controls.archivedFilter.value = "active";
    if (controls.sort) controls.sort.value = "board";
    onChange();
    controls.search.focus();
  },

  normalizeTableSearch(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase();
  },

  filterAndSortTableRows(rows, state) {
    const queryTerms = this.normalizeTableSearch(state.query).split(/\s+/).filter(Boolean);
    const filtered = rows.filter((row) => this.tableRowMatches(row, state, queryTerms));
    return this.sortTableRows(filtered, state.sort);
  },

  tableRowMatches({ card, list }, state, queryTerms) {
    const archivedMode = state.archived || "active";
    if (archivedMode === "active" && card.archived) return false;
    if (archivedMode === "archived" && !card.archived) return false;
    if (state.listId !== "all" && list.id !== state.listId) return false;
    if (state.completion === "open" && card.completed) return false;
    if (state.completion === "completed" && !card.completed) return false;
    if (state.labelKeys.length && !(card.labels || []).some((label) => state.labelKeys.includes(labelKey(label)))) return false;
    if (this.isTeamMode() && state.memberKeys && state.memberKeys.length) {
      const cardKeys = (card.assignees || []).map((a) => memberKey(a)).filter(Boolean);
      const wantsUnassigned = state.memberKeys.includes("__unassigned__");
      const matchesMember = (wantsUnassigned && !cardKeys.length)
        || cardKeys.some((key) => state.memberKeys.includes(key));
      if (!matchesMember) return false;
    }
    if (state.dateFilter && state.dateFilter !== "all" && !matchesDateFilter(card, state.dateFilter)) return false;
    if (!queryTerms.length) return true;
    const searchable = [
      card.code,
      card.title,
      card.details,
      list.title,
      ...(card.labels || []).map((label) => label.name),
      ...(card.assignees || []).map((assignee) => `${assignee.name || ""} ${assignee.email || ""}`),
      ...checklistItems(card.checklists).map((item) => item.text),
    ].join(" ");
    const normalizedSearchable = this.normalizeTableSearch(searchable);
    return queryTerms.every((term) => normalizedSearchable.includes(term));
  },

  sortTableRows(rows, sortMode) {
    if (sortMode === "title") {
      return rows.sort((a, b) => a.card.title.localeCompare(b.card.title, getLocale(), { sensitivity: "base" }));
    }
    if (sortMode === "due") {
      return rows.sort((a, b) => (a.card.dueDate || "9999-12-31").localeCompare(b.card.dueDate || "9999-12-31") || a.boardOrder - b.boardOrder);
    }
    if (sortMode === "updated") {
      return rows.sort((a, b) => String(b.card.updatedAt || "").localeCompare(String(a.card.updatedAt || "")) || a.boardOrder - b.boardOrder);
    }
    return rows;
  },

  openTableLabelFilter({ anchor, availableLabels, state, onChange }) {
    this.openTablePopover(anchor, (popover) => {
      const elements = this.buildTableFilterPopover(popover, t("filters.searchLabels"));
      const context = { elements, availableLabels, state, onChange, rerender: null };
      const renderOptions = () => this.renderTableLabelFilterOptions(context);
      context.rerender = renderOptions;
      elements.search.addEventListener("input", renderOptions);
      elements.clear.addEventListener("click", () => {
        state.labelKeys = [];
        onChange();
        renderOptions();
      });
      renderOptions();
      window.setTimeout(() => elements.search.focus(), 0);
    });
  },

  openTableMemberFilter({ anchor, availableMembers, state, onChange }) {
    this.openTablePopover(anchor, (popover) => {
      const elements = this.buildTableFilterPopover(popover, t("filters.searchMembers"));
      const renderOptions = () => {
        const query = this.normalizeTableSearch(elements.search.value).trim();
        const matches = availableMembers.filter((m) => {
          const text = `${m.name || ""} ${m.email || ""}`;
          return !query || this.normalizeTableSearch(text).includes(query);
        });
        elements.options.replaceChildren();
        const unassignedLabel = t("filters.unassigned");
        if (!query || this.normalizeTableSearch(unassignedLabel).includes(query) || "unassigned".includes(query)) {
          const icon = createElement("span", "ot-member-filter-unassigned");
          try { setIcon(icon, "user-x"); } catch (error) { icon.textContent = "-"; }
          const row = this.popoverRow(icon, unassignedLabel, state.memberKeys.includes("__unassigned__"));
          row.addEventListener("click", () => {
            state.memberKeys = state.memberKeys.includes("__unassigned__")
              ? state.memberKeys.filter((k) => k !== "__unassigned__")
              : [...state.memberKeys, "__unassigned__"];
            onChange();
            renderOptions();
          });
          elements.options.append(row);
        }
        matches.slice(0, 80).forEach((member) => {
          const key = memberKey(member);
          const avatar = buildMemberAvatarElement(this.plugin, member);
          const row = this.popoverRow(avatar, member.name || member.email, state.memberKeys.includes(key));
          row.addEventListener("click", () => {
            state.memberKeys = state.memberKeys.includes(key)
              ? state.memberKeys.filter((item) => item !== key)
              : [...state.memberKeys, key];
            onChange();
            renderOptions();
          });
          elements.options.append(row);
        });
        elements.resultCount.textContent = t("filters.countLabel", {
          count: matches.length,
          unit: matches.length === 1 ? t("filters.memberOne") : t("filters.memberMany"),
        });
        elements.limitNote.textContent = matches.length > 80 ? t("filters.limitNote", { total: matches.length }) : "";
        elements.limitNote.hidden = matches.length <= 80;
        elements.clear.disabled = !state.memberKeys.length;
      };
      elements.search.addEventListener("input", renderOptions);
      elements.clear.addEventListener("click", () => {
        state.memberKeys = [];
        onChange();
        renderOptions();
      });
      renderOptions();
      window.setTimeout(() => elements.search.focus(), 0);
    });
  },

  buildTableFilterPopover(popover, placeholder = t("filters.searchDefault")) {
    popover.classList.add("ot-label-filter-popover");
    const header = createElement("div", "ot-label-filter-header");
    const search = createElement("input", "ot-label-filter-search");
    search.type = "search";
    search.placeholder = placeholder;
    search.setAttribute("aria-label", placeholder);
    const meta = createElement("div", "ot-label-filter-meta");
    const resultCount = createElement("span");
    const clear = createElement("button", "ot-text-button", t("filters.clear"));
    clear.type = "button";
    meta.append(resultCount, clear);
    header.append(search, meta);
    const options = createElement("div", "ot-label-filter-options");
    const limitNote = createElement("div", "ot-label-filter-limit");
    popover.append(header, options, limitNote);
    return { search, resultCount, clear, options, limitNote };
  },

  renderTableLabelFilterOptions({ elements, availableLabels, state, onChange, rerender }) {
    const query = this.normalizeTableSearch(elements.search.value).trim();
    const matches = availableLabels.filter((label) => !query || this.normalizeTableSearch(label.name).includes(query));
    elements.options.replaceChildren();
    matches.slice(0, 80).forEach((label) => {
      const key = labelKey(label);
      const dot = createElement("span", "ot-label-filter-dot");
      dot.style.backgroundColor = label.color;
      const row = this.popoverRow(dot, label.name, state.labelKeys.includes(key));
      row.addEventListener("click", () => {
        state.labelKeys = state.labelKeys.includes(key)
          ? state.labelKeys.filter((item) => item !== key)
          : [...state.labelKeys, key];
        onChange();
        rerender();
      });
      elements.options.append(row);
    });
    if (!matches.length) elements.options.append(createElement("div", "ot-popover-empty", t("filters.noMatchingLabels")));
    elements.resultCount.textContent = t("filters.countLabel", {
      count: matches.length,
      unit: matches.length === 1 ? t("filters.labelOne") : t("filters.labelMany"),
    });
    elements.limitNote.textContent = matches.length > 80 ? t("filters.limitNote", { total: matches.length }) : "";
    elements.limitNote.hidden = matches.length <= 80;
    elements.clear.disabled = !state.labelKeys.length;
  },

  // A small custom dropdown anchored under `anchor`. Obsidian's Menu can only show
  // text + a lucide icon, but the status picker needs a colored dot and the member
  // picker needs profile pictures — so those use this instead. `build(pop, close)`
  // fills the rows. It survives a board re-render (it lives on document.body), so
  // the assignee picker can stay open across multi-select toggles.
  openTablePopover(anchor, build) {
    closeMemberPickerPopover();
    this.closeTablePopover();
    const pop = createElement("div", "ot-popover");
    const rect = anchor.getBoundingClientRect();
    pop.style.top = `${Math.round(rect.bottom + 4)}px`;
    pop.style.left = `${Math.round(rect.left)}px`;
    pop.style.minWidth = `${Math.max(190, Math.round(rect.width))}px`;
    document.body.append(pop);
    this._tablePopoverAnchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    const close = () => this.closeTablePopover();
    build(pop, close);
    const popRect = pop.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - popRect.width - 8);
    pop.style.left = `${Math.min(Math.max(8, Math.round(rect.left)), maxLeft)}px`;
    if (popRect.bottom > window.innerHeight - 8) {
      const maxTop = Math.max(8, window.innerHeight - popRect.height - 8);
      pop.style.top = `${Math.max(8, Math.min(Math.round(rect.top - popRect.height - 4), maxTop))}px`;
    }
    const onDown = (event) => { if (!pop.contains(event.target)) close(); };
    const onKey = (event) => { if (event.key === "Escape") close(); };
    // Attach synchronously: the picker opens on a `click`, so THIS gesture's
    // mousedown already fired before we get here — the outside-close handler can't
    // self-trigger on it, and there's no deferred-add window that could leak.
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    pop._cleanup = () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
    this._tablePopover = pop;
  },

  closeTablePopover() {
    if (!this._tablePopover) return;
    if (this._tablePopover._cleanup) this._tablePopover._cleanup();
    this._tablePopover.remove();
    this._tablePopover = null;
    if (this._tablePopoverAnchor) this._tablePopoverAnchor.setAttribute("aria-expanded", "false");
    this._tablePopoverAnchor = null;
  },

  popoverRow(leading, label, checked) {
    const row = createElement("button", "ot-popover-row");
    row.type = "button";
    if (leading) row.append(leading);
    row.append(createElement("span", "ot-popover-label", label));
    if (checked) {
      const check = createElement("span", "ot-popover-check");
      try { setIcon(check, "check"); } catch (error) { check.textContent = "✓"; }
      row.append(check);
    }
    return row;
  },
};

module.exports = { tableFilterMethods };
