/**
 * ZotFlow Evo (fork): what a comment or a highlight dragged out of the
 * reader becomes when it is dropped into a note.
 *
 *   syntax + " " + body + " " + reference
 *
 * - `syntax` is the list callout syntax of its kind and colour (settings,
 *   List Callouts; empty: none).
 * - `body` is the highlighted text in quotation marks (a highlight or
 *   selected text dragged from the page) or the comment (dragged from the
 *   note strip).
 * - `reference` is one template for both (settings): by default author,
 *   year, short title and page in brackets, linked to the place in the
 *   document (a PDF or a snapshot; a snapshot has no page).
 *
 * Each is a list item on a line of its own (beta.41, `utils/evo-drop-lines`):
 * on an empty line or list item there, else below the block it was dropped
 * on (above it, dropped at its start), at its level and in its quote or
 * callout; a line's text is never split. (Beta.33: the per-colour text
 * before and after a drop is gone; the syntax took its place.)
 *
 * A drop with a modifier key held is left to the citation formats of
 * `citation-helper.ts`. See FORK.md.
 */
import { services } from "services/services";
import { takeDropPosition } from "ui/editor/drop-position";
import { calloutSyntax } from "utils/evo-list-callouts";
import { placeDrop } from "utils/evo-drop-lines";

import type { Editor, EditorPosition } from "obsidian";
import type { DropMode } from "utils/evo-drop-lines";
import type { AnnotationJSON } from "types/zotero-reader";
import type { ZotFlowCitationPayload } from "ui/editor/citation-helper";

/** The eight annotation colours of the Zotero reader, in its order. */
export const ANNOTATION_COLORS: readonly { name: string; hex: string }[] = [
    { name: "Yellow", hex: "#ffd400" },
    { name: "Red", hex: "#ff6666" },
    { name: "Green", hex: "#5fb236" },
    { name: "Blue", hex: "#2ea8e5" },
    { name: "Purple", hex: "#a28ae5" },
    { name: "Magenta", hex: "#e56eee" },
    { name: "Orange", hex: "#f19837" },
    { name: "Gray", hex: "#aaaaaa" },
];

/** Opening and closing mark around dropped highlight text. */
const QUOTE_OPEN = "“";
const QUOTE_CLOSE = "”";

/**
 * The link that opens the document at an annotation, or — for selected text
 * that is not an annotation — at its place: the page of a PDF, the passage
 * of a snapshot.
 */
export function readerLink(annotation: AnnotationJSON): string {
    const libraryID = annotation.libraryID;
    if (annotation.id) {
        return `obsidian://zotflow?type=open-annotation&libraryID=${libraryID}&key=${annotation.id}`;
    }
    // A place in a PDF has a page; in a snapshot it is a selector, which the
    // reader takes as it is.
    const position: unknown = annotation.position;
    const pageIndex = (position as { pageIndex?: unknown } | undefined)
        ?.pageIndex;
    const place =
        typeof pageIndex === "number" || !position
            ? { pageIndex: typeof pageIndex === "number" ? pageIndex : 0 }
            : { position };
    const navigation = encodeURIComponent(JSON.stringify(place));
    return `obsidian://zotflow?type=open-attachment&libraryID=${libraryID}&key=${annotation.parentItem ?? ""}&navigation=${navigation}`;
}

/**
 * One drop, put together: the list callout's syntax, then the highlighted
 * text in quotation marks (or the comment), then the reference.
 *
 * @param source What was dragged: the highlight itself, or its comment.
 * @param reference The rendered reference template.
 * @param syntax The list callout syntax of its kind and colour ('' for none).
 */
export function composeDrop(
    source: "highlight" | "comment",
    annotation: AnnotationJSON,
    reference: string,
    syntax = "",
): string {
    const text = (annotation.text ?? "").trim();
    const comment = (annotation.comment ?? "").trim();
    // An image or ink annotation has no text to quote.
    const body =
        source === "highlight"
            ? text
                ? QUOTE_OPEN + text + QUOTE_CLOSE
                : ""
            : comment;
    const line = [body, reference].filter(Boolean).join(" ");
    return syntax && line ? `${syntax} ${line}` : line;
}

/**
 * Comments as plain text, for a drop that is not into a markdown editor of
 * this vault (and for the local reader, whose files have no Zotero link).
 */
export function plainCommentDrop(annotations: AnnotationJSON[]): string {
    return annotations
        .map((annotation) => (annotation.comment ?? "").trim())
        .filter(Boolean)
        .join("\n");
}

async function renderReference(
    payload: ZotFlowCitationPayload,
    annotation: AnnotationJSON,
    template: string,
): Promise<string> {
    if (!template.trim()) return "";
    // Imported late: `citation-helper.ts`, which calls into this module, is
    // also loaded where the worker bridge is not (its unit tests).
    const { workerBridge } = await import("bridge");
    const out = await workerBridge.displayTitle.renderTemplate(
        payload.libraryID,
        payload.key,
        template,
        {
            text: (annotation.text ?? "").trim(),
            comment: (annotation.comment ?? "").trim(),
            // Left out when there is none (a snapshot has no pages), so that
            // a template can test for it: to Liquid an empty text is true.
            page: annotation.pageLabel || undefined,
            link: readerLink(annotation),
            color: annotation.color ?? "",
            annotation,
        },
    );
    return out.trim();
}

async function resolveReaderDrop(
    payload: ZotFlowCitationPayload,
): Promise<string[]> {
    const source = payload.evoSource === "comment" ? "comment" : "highlight";
    const settings = services.settings;
    const lines: string[] = [];
    for (const annotation of payload.annotations ?? []) {
        // A comment drag of an annotation without a comment drops nothing.
        if (source === "comment" && !(annotation.comment ?? "").trim()) {
            continue;
        }
        const reference = await renderReference(
            payload,
            annotation,
            settings.evoDropLinkTemplate,
        );
        lines.push(
            composeDrop(
                source,
                annotation,
                reference,
                calloutSyntax(settings.evoListCallouts, source, annotation.color),
            ),
        );
    }
    return lines.filter(Boolean);
}

/**
 * Highlights and comments dragged without a Zotero item (the local reader):
 * their embeds or comments, as a JSON list, dropped as blocks of their own.
 */
export const EVO_DROP_BLOCKS_MIME = "application/x-zotflow-evo-blocks";

/**
 * A drop of `EVO_DROP_BLOCKS_MIME` into a note: each a paragraph of its
 * own, on lines of their own. Returns false when the drop is not one (or a
 * modifier key is held: then Obsidian drops the text where it falls).
 */
export function handleBlockDrop(evt: DragEvent, editor: Editor): boolean {
    const raw = evt.dataTransfer?.getData(EVO_DROP_BLOCKS_MIME);
    if (!raw) return false;
    if (evt.shiftKey || evt.ctrlKey || evt.metaKey || evt.altKey) return false;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return false;
    }
    if (!Array.isArray(parsed)) return false;
    const blocks = parsed.filter(
        (b): b is string => typeof b === "string" && !!b.trim(),
    );
    if (!blocks.length) return false;
    evt.preventDefault();
    insertDropped(editor, takeDropPosition(evt, editor), blocks, "plain");
    return true;
}

/** Put dropped lines in the note, each on a line of its own (beta.41). */
export function insertDropped(
    editor: Editor,
    at: EditorPosition,
    items: string[],
    mode: DropMode,
): void {
    const lines = editor.getValue().split("\n");
    const placed = placeDrop(lines, at.line, at.ch, items, mode);
    if (!placed) return;
    const offset = editor.posToOffset(placed.from);
    editor.replaceRange(placed.text, placed.from, placed.to);
    editor.setCursor(editor.offsetToPos(offset + placed.end));
}

/**
 * Handle the drop of a comment or highlight dragged out of the reader.
 * Returns false when the drop is not one of these (or a modifier key asks
 * for a citation format), so the caller carries on as before.
 */
export function handleReaderDrop(
    evt: DragEvent,
    editor: Editor,
    payload: ZotFlowCitationPayload,
): boolean {
    if (!payload.evoSource || !payload.annotations?.length) return false;
    if (evt.shiftKey || evt.ctrlKey || evt.metaKey || evt.altKey) return false;

    const pos = takeDropPosition(evt, editor);
    const baselineDoc = editor.getValue();
    resolveReaderDrop(payload)
        .then((items) => {
            if (!items.length) return;
            // The reference rendered in the worker; if the note changed in
            // the meantime, insert where the cursor is now.
            const dropped = editor.getValue() === baselineDoc ? pos : editor.getCursor();
            insertDropped(editor, dropped, items, "list");
        })
        .catch((error) => {
            services.logService.error(
                "Failed to insert a comment or highlight dropped from the reader",
                "EvoDrop",
                error,
            );
            services.notificationService.notify(
                "error",
                "Could not insert the dropped text. Check the reference template in the settings.",
            );
        });
    return true;
}
