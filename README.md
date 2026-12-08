# Kanux

[![Obsidian](https://img.shields.io/badge/Obsidian-1.5%2B-7c3aed?logo=obsidian&logoColor=white)](https://obsidian.md)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-663399.svg)](LICENSE)

Kanban boards and tables for Obsidian where every card is a real Markdown note in your vault: searchable, linkable and editable outside the board.

Works offline with unlimited boards. Pair it with **Sync Deck** for cross-device sync, shared vaults, members and live presence. Interface in **English** and **Español**.

![Kanux running in a full Obsidian workspace](<kanux-docs/images/Full window.png>)

## Features

- **Board and Table views** of the same cards, with shared search and filters (lists, labels, members, due dates, completion, archive).
- **Lists** with colors, WIP limits, collapsing and drag and drop.
- **Cards** with labels, members, dates, images, archive, PDF export and move between boards.
- **Embedded Obsidian editor** for descriptions, with Live Preview and autocompletion; saves as you type.
- **Checklists** with colors, descriptions, assignees, per-item notes and a foldable Completed section.
- **Card templates** with optional running codes (`BUG-014`) that survive renames.
- **Dependencies** between cards and checklists that inform, warn or block.
- **Per-board appearance:** backgrounds, colors, typography, density and presets.
- **Plain Markdown storage:** move notes and folders anywhere; Kanux keeps track.
- **Commands, undo and keyboard navigation**, with reduced-motion support.

![Kanux Board view with colored lists and cards](<kanux-docs/images/Kanux Board.png>)

![Kanux Table view with filters, lists, dates, and labels](<kanux-docs/images/Kanux Table.png>)

![Complete Kanux card editor](<kanux-docs/images/View of the card.png>)

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **Kanux**, install and enable it.

Manual install: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/jasonqg26/Kanux/releases/latest) into `Your Vault/.obsidian/plugins/kanux/`, then enable **Kanux**.

## Quick start

1. Click the Kanux ribbon icon or run `Kanux: Open board`.
2. Create a board; it starts with **To do**, **Doing** and **Done**.
3. Add cards and drag them between lists.
4. Open a card for labels, dates, description, images and checklists.
5. Switch to **Table** for an overview of every list.

The [user guide](kanux-docs/USER-GUIDE.md) covers templates, dependencies, appearance, storage format and custom CSS.

## Network, accounts and privacy

- Local boards work offline, need no account, and contain no telemetry or ads. The interface includes a link to the optional Sync Deck companion.
- Network access happens only through **Sync Deck**, when it is installed, enabled and signed in: file sync, members, live presence and edit locks. New Sync Deck vaults end-to-end encrypt files, paths and board/card identifiers; account and activity metadata remain visible to the service.
- Sync Deck needs an account. Its free plan may limit synced boards; the paid plan removes the limit. Local Kanux boards are always unlimited.
- Kanux lists vault file paths to find its boards and fill note/image pickers. It reads or changes file contents only for a board operation or an explicit action.
- The clipboard is used only when you paste into a card or copy an image from it.
- PDF exports are saved inside the vault through Obsidian's API; nothing is written outside the vault.

## Development

See [kanux-docs/DESARROLLO.md](kanux-docs/DESARROLLO.md) (in Spanish).

## Credits

Kanux started from [ismailivanov/task-deck](https://github.com/ismailivanov/task-deck) and has since grown into a substantially expanded plugin. Thanks to Ismail Ivanov for releasing it under the MIT License; you can support his work through [Buy Me a Coffee](https://buymeacoffee.com/carbon06).

## License

[GNU AGPL v3](LICENSE), with an [additional linking exception for Obsidian](OBSIDIAN-LINKING-EXCEPTION.md). Portions from `ismailivanov/task-deck` keep their MIT notice in [LICENSES/MIT-upstream.txt](LICENSES/MIT-upstream.txt). See [NOTICE](NOTICE).
