const { MarkdownRenderer, Menu, Notice } = require("obsidian");
const { createElement, iconButton, imageMarkupWithSize, t } = require("../helpers");
const { splitDetailSegments } = require("./details-markdown");
const { imageRunAround, isBlankMdSegment } = require("./modal-ui");
const { copyImageToClipboard, applyStoredImageWidth, gridColumnWidth, enableImageResize } = require("./card-detail-images");

const COLLAPSED_MAX = 340;

/**
 * Renders the read-mode Markdown preview with inline image copy/resize/grid
 * controls, collapsible clamping, internal wikilinks, and click-to-edit.
 */
function createDetailsPreview({ modal, preview, onEdit }) {
  const renderPreview = () => {
    preview.replaceChildren();
    preview.classList.remove("is-hidden");
    const markdown = modal.currentDetailsText();
    if (!markdown.trim()) {
      preview.append(createElement("span", "ot-empty-text", t("modals.details.empty")));
      return;
    }

    // Render the note as ONE flowing document: split into ordered text/image
    // segments, render text via Markdown and images ourselves (MarkdownRenderer
    // doesn't reliably turn ![[img]] into a real image inside a modal). This
    // keeps each image exactly where it was added, inline with the text.
    const body = createElement("div", "ot-details-body");
    preview.append(body);
    const segs = splitDetailSegments(markdown);

    // Grid layout for the run of images around segIndex: writes an even column
    // width into every embed of the run (descending offsets, so earlier
    // splices can't shift later ones), saves, and re-renders.
    const applyGridToSegRun = async (segIndex, columns) => {
      const run = imageRunAround(segs, segIndex, isBlankMdSegment);
      if (!run.length) return;
      const width = columns ? gridColumnWidth(modal, preview.clientWidth || 640, columns) : 0;
      let source = modal.localDetails;
      [...run].sort((a, b) => b.start - a.start).forEach((s) => {
        source = source.slice(0, s.start) + imageMarkupWithSize(s.markup, width) + source.slice(s.end);
      });
      modal.localDetails = source;
      await modal.saveNow();
      renderPreview();
    };

    segs.forEach((seg, segIndex) => {
      if (seg.type === "img") {
        appendPreviewImageSegment({ modal, body, seg, segIndex, applyGridToSegRun, renderPreview });
        return;
      }
      const text = seg.text.trim();
      if (!text) return;
      const chunk = createElement("div", "ot-md-chunk");
      body.append(chunk);
      try {
        Promise.resolve(
          MarkdownRenderer.render(modal.app, text, chunk, modal.card.filePath || "", undefined)
        ).catch((error) => {
          console.error(error);
          chunk.textContent = text;
        });
      } catch (error) {
        chunk.textContent = text;
      }
    });

    // Collapse a long description behind a "Show more" toggle. Re-checked once
    // more after a moment so late-loading images are counted.
    const applyClamp = () => {
      if (preview.querySelector(".ot-details-more")) return;
      if (body.scrollHeight <= COLLAPSED_MAX + 48) return;
      body.classList.add("is-clamped");
      const more = createElement("button", "ot-details-more", t("modals.details.showMore"));
      more.type = "button";
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        const collapsed = body.classList.toggle("is-clamped");
        more.textContent = collapsed ? t("modals.details.showMore") : t("modals.details.showLess");
      });
      preview.append(more);
    };
    requestAnimationFrame(applyClamp);
    window.setTimeout(applyClamp, 400);
  };

  // Click-to-edit: clicking the description opens the editor directly - no
  // trip to the Edit button. Guards keep the read view copy-friendly:
  // - a click that ends a TEXT SELECTION (drag-select, double-click a word)
  //   must select/copy, not switch to the editor;
  // - images, links, and buttons (Copy image, Show more) keep their own click
  //   behavior and never flip to edit.
  preview.addEventListener("click", (event) => {
    const internalLink = event.target.closest("a.internal-link");
    if (internalLink) {
      event.preventDefault();
      event.stopPropagation();
      const target = internalLink.dataset.href || internalLink.getAttribute("data-href") || internalLink.getAttribute("href");
      if (!target) return;
      const sourcePath = (modal.card && modal.card.filePath) || "";
      const newLeaf = event.ctrlKey || event.metaKey;
      modal.close();
      Promise.resolve(modal.app.workspace.openLinkText(target, sourcePath, newLeaf)).catch((error) => {
        console.error(error);
        new Notice(t("modals.details.openLinkedNoteFailed"));
      });
      return;
    }
    if (modal.readOnly) return;
    if (event.target.closest("img, a, button, .ot-inline-image")) return;
    const selection = window.getSelection();
    if (selection && selection.toString()) return;
    onEdit();
  });

  renderPreview();
  return renderPreview;
}

function appendPreviewImageSegment({ modal, body, seg, segIndex, applyGridToSegRun, renderPreview }) {
  const resolved = modal.plugin.resolveCardImage(modal.card, seg.target);
  const wrap = createElement("div", "ot-inline-image");
  if (!resolved || !resolved.src) {
    wrap.append(createElement("span", "ot-image-missing", seg.target.split("/").pop() || t("modals.details.imageFallback")));
    body.append(wrap);
    return;
  }

  const img = createElement("img", "");
  img.src = resolved.src;
  img.alt = resolved.name || "";
  img.loading = "lazy";
  wrap.append(img);

  // Hover chip: copy the image to the clipboard without entering edit
  // mode (and without opening the file).
  const copyButton = iconButton("copy", t("modals.details.copyImage"), async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      await copyImageToClipboard(modal, img);
      new Notice(t("modals.details.imageCopiedNotice"));
    } catch (error) {
      new Notice(t("modals.details.imageCopyFailedNotice"));
    }
  });
  copyButton.classList.add("ot-image-copy");
  wrap.append(copyButton);
  applyStoredImageWidth(modal, img, seg.markup);

  // Resize straight from the read view - the width is stored in the
  // note's embed markup (Obsidian's |300 syntax), so it renders the
  // same when the card note opens in Obsidian.
  if (!modal.readOnly) {
    enableImageResize(modal, wrap, img, {
      getMarkup: () => seg.markup,
      onCommit: async (width) => {
        const next = imageMarkupWithSize(seg.markup, width);
        if (next === seg.markup) return;
        // Splice at the segment's own offsets - replacing by string
        // would hit the wrong copy when the same image (and size)
        // appears twice in one note.
        const source = modal.localDetails;
        modal.localDetails = source.slice(0, seg.start) + next + source.slice(seg.end);
        seg.markup = next;
        await modal.saveNow();
        renderPreview();
      },
    });
    // Grid chip: lay the surrounding image run out as 2/3/4 columns.
    const gridChip = iconButton("layout-grid", t("modals.details.arrangeImages"), (event) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = new Menu();
      [2, 3, 4].forEach((columns) => {
        menu.addItem((item) => item.setTitle(t("modals.details.columnsSideBySide", { count: columns })).onClick(() => {
          applyGridToSegRun(segIndex, columns).catch(console.error);
        }));
      });
      menu.addItem((item) => item.setTitle(t("modals.details.fullWidth")).onClick(() => {
        applyGridToSegRun(segIndex, 0).catch(console.error);
      }));
      menu.showAtMouseEvent(event);
    });
    gridChip.classList.add("ot-image-grid-chip");
    wrap.append(gridChip);
  }
  body.append(wrap);
}

module.exports = {
  createDetailsPreview,
};
