# Kanux user guide

Everything Kanux does, one topic per section. For a quick overview and install steps, see the [README](../README.md).

- [Boards, lists and views](#boards-lists-and-views)
- [Cards](#cards)
- [Card templates](#card-templates)
- [Dependencies and blocking](#dependencies-and-blocking)
- [Appearance](#appearance)
- [Sync Deck and teams](#sync-deck-and-teams)
- [How cards are stored](#how-cards-are-stored)
- [Custom CSS](#custom-css)

## Boards, lists and views

New boards start with **To do**, **Doing** and **Done**. Lists can be colored, collapsed locally, reordered by drag and drop, and given an optional WIP limit that warns when a list overflows.

**Board** shows lists as columns; **Table** shows the same cards as rows you can search, filter, sort and edit. Both share the same filters: list, labels, members (including unassigned), due date (overdue, today, this week, no dates), completion and archive state.

![Filtering cards by labels](<images/Filters by tags.png>)

Move between boards from the Kanux header or with `Kanux: Switch board`.

![Overview containing multiple Kanux boards](<images/View of multiple boards.png>)

![Quick access to other Kanux boards](<images/Easy access to your other boards.png>)

Commands: `Open board`, `Switch board`, `Toggle Board / Table view`, `Add card to first list`, `Quick add card`, `Create card from current note`, `Open archived cards` and `Undo last change` (also `Cmd/Ctrl+Z`).

## Cards

A card holds labels, members, start and due dates, a Markdown description, images and any number of colored checklists. **Open note** jumps to the underlying file.

![Start and due dates displayed on a card](<images/View of the date on a card.png>)

- **Description:** written in an embedded Obsidian editor with Live Preview, a formatting toolbar and note/tag autocompletion. On wide screens it opens as a side panel. It saves as you type; `Mod+S` or `Esc` closes the field.
- **Checklists:** each one has its own color, optional description, progress bar and a foldable **Completed** section. Items can be assigned to members and opened as their own note. Folding is saved in the note.
- **Images:** add, paste, resize, reorder and copy; files go to the board's `attachments/` folder.
- **Archive:** hides a card without deleting its note. Restore or delete it from **Archived**.
- **Other actions:** duplicate, move to another board, link an existing note as a card, export to PDF, or move to trash.

![Card description open in the embedded Markdown editor side panel](<images/Native Markdown Editor.png>)

![Description written for a single checklist](<images/Description for a checklist.png>)

![Expanded Markdown document linked to a checklist task](<images/View of the document linked to a check-list-item.png>)

## Card templates

The **Add card** menu ends with **New template**; a card's menu has **Save as template**. Templates are notes in `<board>/templates/` and never show on the board.

![Add card menu listing the board's card templates](<images/Templates for the cards.png>)

**New card from template** (in a list's menu) creates the card in that list. If the description has blanks like `As a [ ] I want [ ]`, the caret starts in the first one.

**Manage templates** lists them: click to edit the note, the trash icon deletes it. Cards already made from a template are not affected.

### Running codes

Turn on **Numbering** and every card made from the template gets a code: `BUG-001`, `BUG-002`… You choose the prefix, separator (`-`, `.`, `/`, `#`, `_` or none), next number and padding.

![Template editor with incremental numbering enabled](<images/Modal for creating new templates.png>)

- The code is stored as `kanux-card-code`, not in the title, so renaming keeps it and Table search finds it.
- The counter lives in the template note (`kanux-id-next`). **Manage templates** can restart it and tells you how many cards already use those numbers.
- How codes look (outlined, filled, soft or plain; color; position) is a board setting in **Customize → Card codes**.
- Two devices creating cards offline from the same template can get the same number.

## Dependencies and blocking

A card, or a single checklist, can depend on other cards. A dependency is met when that card is completed.

![Card sidebar showing blocking, warning, and linked dependencies](<images/Card modality with dependencies.png>)

- A **card** dependency guards moving the card to another list. Reordering inside a list is never blocked.
- A **checklist** dependency guards ticking its items. Unticking is always allowed.

Each dependency has a level: **no blocking** (informational, the default), **warn** (asks before continuing) or **block** (stops the action). The strongest unmet level wins. A dependency on a deleted card shows as missing and never blocks.

![Dependencies attached to a single checklist](<images/Checklists with dependencies.png>)

## Appearance

**Customize** changes one board without touching your Obsidian theme: background (color, gradient or local image), colors, spacing, typography, density, borders, shadows, animations, labels and card codes. A preview strip shows the result live. Save presets or copy the look of another board.

![Kanux per-board customization window with its live preview strip](<images/View to customize your Kanux dashboard..png>)

![Kanux background customization controls](<images/Full customization of the Kanux background.png>)

![Kanux board with a customized image background](<images/Customized background with an image.png>)

## Sync Deck and teams

Kanux works fully offline. Install **Sync Deck**, sign in and open a synced vault to sync the board index, cards and attachments across devices. Shared vaults add member assignment, card locks and live presence.

![Kanux card with Sync Deck collaboration enabled](<images/View of a card with the sync functionality enabled.png>)

Members can also be local, without Sync Deck: they live in `Kanux Members.md`. If you work alone, turn off **Team mode** in Settings.

![Assigning specific checklist tasks to team members](<images/Assign specific tasks to members of your team.png>)

![Multiple people collaborating through Sync Deck](<images/Ability to work with multiple people tacks to Sync Deck.png>)

## How cards are stored

Each board is a folder (under **Default boards folder** in Settings, or the vault root). You can move cards or board folders anywhere; Kanux follows renames without duplicating files.

```text
Product Launch/
├── Product Launch.md          board index: list order, WIP limits, graph links
├── cards/
│   └── Write launch announcement.md
├── templates/                 card templates, ignored by the board
├── checklist-items/           notes opened from a checklist task
└── attachments/               images pasted into a description
```

Card metadata lives in frontmatter; the description and checklists are plain Markdown. Local UI state (filters, collapsed columns, view mode) stays in the plugin folder.

| Key | Holds |
| --- | --- |
| `kanban-card-id`, `kanban-board-id`, `kanban-list-id` | Identity and placement |
| `kanux-card-code` | Running code from a template |
| `position` | Order inside its list |
| `tags` | `kanux/board/list`, for search and the graph |
| `kanux-board`, `kanux-list`, `kanux-list-color` | Readable names and list color |
| `labels`, `assignees` | Labels and members |
| `depends-on` | `card-id\|none\|warn\|block` |
| `completed`, `archived`, `start`, `due` | Progress, archive state and dates |

Checklists keep their metadata in hidden comments on the heading (`kanux-checklist-id`, `-color`, `-depends`, `-collapsed`) and on each item (`kanux-item-id`).

Two other note types live in a board folder and are never read as cards:

- **Templates:** `kanux-template: true`, plus `kanux-id-prefix`, `-separator`, `-next`, `-pad` when numbering.
- **Checklist-item notes:** `kanux-checklist-item: true` and `kanux-card-id`, with a `Card:` link back.

## Custom CSS

Kanux sets its own CSS variables from **Customize**; don't override those by hand. These six are only read, never set, so a snippet can change them safely:

| Variable | Controls | Default |
| --- | --- | --- |
| `--ot-save-color` | Save buttons, confirmed states | `--color-green` |
| `--ot-done-color` | Completed cards and checklists | `--color-green` |
| `--ot-warn-color` | Warning dependencies | `#c2620f` |
| `--ot-danger-color` | Delete, blocking, overdue | `--color-red` |
| `--ot-board-background` | Board surface | `--background-primary` |
| `--ot-list-shadow` | List column shadow | `0 2px 8px rgb(0 0 0 / 14%)` |

Put a snippet in `.obsidian/snippets/` scoped to `.ot-board-root`:

```css
.ot-board-root {
  --ot-danger-color: #b4232a;
}
```
