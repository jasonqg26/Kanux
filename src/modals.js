// Barrel for the modal modules so consumers keep one import path.
const { CreateBoardModal, TextPromptModal, VaultFolderSuggestModal, ConfirmModal, alertAction, confirmAction } = require("./modals/prompt-modals");
const { LabelPickerModal } = require("./modals/label-picker-modal");
const { ListColorModal } = require("./modals/list-color-modal");
const { BoardAppearanceModal } = require("./modals/board-appearance-modal");
const { CardDatesModal } = require("./modals/card-dates-modal");
const { AboutModal } = require("./modals/about-modal");
const { CardModal } = require("./modals/card-modal");
const { CardPickerModal } = require("./modals/card-picker-modal");
const { CardTemplateModal } = require("./modals/card-template-modal");
const { CardTemplateLibraryModal } = require("./modals/card-template-library-modal");
const { BoardSwitchModal, MoveCardToBoardModal, QuickAddCardModal } = require("./modals/board-list-picker-modal");
const { ArchivedCardsModal } = require("./modals/archived-cards-modal");
const {
  buildMemberAvatarElement,
  closeMemberPickerPopover,
  openKanuxMembersSettings,
  openMemberPickerPopover,
} = require("./modals/member-picker-popover");
const { detailsMdToHtml, autoformatCommandForPrefix, inlineAutoformatMatch, splitDetailSegments } = require("./modals/details-markdown");

module.exports = {
  ConfirmModal,
  CreateBoardModal,
  TextPromptModal,
  VaultFolderSuggestModal,
  LabelPickerModal,
  ListColorModal,
  BoardAppearanceModal,
  CardDatesModal,
  AboutModal,
  CardModal,
  CardPickerModal,
  CardTemplateModal,
  CardTemplateLibraryModal,
  BoardSwitchModal,
  MoveCardToBoardModal,
  QuickAddCardModal,
  ArchivedCardsModal,
  buildMemberAvatarElement,
  closeMemberPickerPopover,
  openKanuxMembersSettings,
  openMemberPickerPopover,
  alertAction,
  confirmAction,
  detailsMdToHtml,
  autoformatCommandForPrefix,
  inlineAutoformatMatch,
  splitDetailSegments,
};
