/**
 * ZotFlow Evo (fork): images in notes that name a Zotero attachment,
 * `![title](zotero://select/library/items/KEY)` (what dragging an image out
 * of the library inserts). Obsidian shows such a link as an image whose
 * source it cannot load; ZotFlow puts the file's bytes in its place, read
 * from wherever the file is on this device (see image-source.ts). The note
 * keeps the Zotero address, the same on every computer.
 *
 * Reading view: a Markdown post-processor. Live preview: the image widgets
 * are found as they appear (a MutationObserver on the editor); CodeMirror
 * ignores changes inside its widgets, so setting their source is safe.
 */
import { ViewPlugin } from "@codemirror/view";

import { services } from "services/services";
import { acquireImageUrl } from "ui/evo-image/image-source";
import { parseZoteroItemUri } from "utils/evo-zotero-links";

import type { Plugin } from "obsidian";
import type { EditorView } from "@codemirror/view";

const SELECTOR = 'img[src^="zotero://select/"]';

/** Show one image from its Zotero file. */
function swap(img: HTMLImageElement): void {
    const src = img.getAttribute("src") ?? "";
    const address = parseZoteroItemUri(src);
    if (!address) return;
    const libraryID = address.group ?? services.libraryCache.personalLibraryID();
    // Keep the address for later (a copy of the element, a second pass).
    img.dataset.zotflowSrc = src;
    img.addClass("zotflow-zotero-image");
    // Nothing to show meanwhile: the broken-image glyph is not shown.
    img.removeAttribute("src");
    if (libraryID === null) {
        missing(img);
        return;
    }
    // Kept until the plugin unloads (shared by every note showing it).
    acquireImageUrl(libraryID, address.key).then(
        (url) => {
            if (!url) missing(img);
            else if (img.dataset.zotflowSrc === src) img.src = url;
        },
        (e: unknown) => {
            services.logService.warn(
                `The image ${libraryID}/${address.key} is not available`,
                "EvoImage",
                e,
            );
            missing(img);
        },
    );
}

function missing(img: HTMLImageElement): void {
    img.addClass("is-missing");
    const text = "This Zotero image is not available on this device";
    img.setAttribute("aria-label", text);
    img.setAttribute("title", text);
}

/** Every Zotero image under `root` (and `root` itself). */
export function swapZoteroImages(root: Element): void {
    if (root.instanceOf(HTMLImageElement) && root.matches(SELECTOR)) swap(root);
    for (const img of Array.from(root.querySelectorAll<HTMLImageElement>(SELECTOR))) {
        swap(img);
    }
}

/** Live preview: images appear (and are rebuilt) as the note is edited. */
const livePreviewImages = ViewPlugin.fromClass(
    class {
        private observer: MutationObserver;

        constructor(view: EditorView) {
            this.observer = new MutationObserver((records) => {
                for (const record of records) {
                    if (record.type === "attributes") {
                        const target = record.target;
                        if (target.instanceOf(Element)) swapZoteroImages(target);
                        continue;
                    }
                    for (const node of Array.from(record.addedNodes)) {
                        if (node.instanceOf(Element)) swapZoteroImages(node);
                    }
                }
            });
            this.observer.observe(view.contentDOM, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ["src"],
            });
            swapZoteroImages(view.contentDOM);
        }

        destroy() {
            this.observer.disconnect();
        }
    },
);

export function registerZoteroImageLinks(plugin: Plugin): void {
    plugin.registerMarkdownPostProcessor((el) => swapZoteroImages(el));
    plugin.registerEditorExtension([livePreviewImages]);
}
