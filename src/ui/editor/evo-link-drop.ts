/**
 * ZotFlow Evo (fork): items dragged out of the library browser are dropped
 * into a note as links to their source notes — one link at the cursor, any
 * further ones each on a line of its own below. In a list (or a quote) the
 * further lines continue it.
 *
 * Shift held: one numbered footnote at the drop citing them all, Pandoc's
 * citation without a page (`[^1]: [@a; @b]`). Ctrl/Cmd held: the same
 * links, readable ("Kittler - 1980 - Autorschaft und Liebe" as their text).
 * Alt held: their bibliography entries as plain text, in the active
 * citation style (as Zotero's Edit → Copy Bibliography). Other keys are
 * left to the citation formats of `citation-helper.ts`. See FORK.md.
 */
import { TFile } from "obsidian";

import { services } from "services/services";
import { takeDropPosition } from "ui/editor/drop-position";
import { ZOTFLOW_CITATION_MIME, insertCitationResult } from "ui/editor/citation-helper";
import { formatCluster, type ClusterItem } from "utils/evo-footnotes";

import type { CitationResult } from "services/citation-service";

import type { Editor, EditorPosition, MarkdownFileInfo, MarkdownView } from "obsidian";

/** MIME type of the drag payload the library browser sets. */
export const ZOTFLOW_SOURCE_LINKS_MIME = "application/zotflow-source-links";

/** What a drag from the library browser carries. */
export interface SourceLinksPayload {
    type: "zotflow-source-links";
    /**
     * `label`: the readable link's text (Ctrl/Cmd), made where the drag starts.
     * `link`: ZotFlow Evo — what an item without a source note drops as, made
     * where the drag starts (a standalone PDF's plugin link, an image's embed).
     */
    items: { libraryID: number; key: string; label?: string; link?: string }[];
}

/** What a drop of library items with the keys held inserts. */
export type SourceLinkDropKind = "link" | "readable" | "bibliography" | "footnote";

/** The kind of a drop from the keys held, or null when other keys are held (left to the citation formats). */
export function sourceLinkDropKind(evt: {
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
}): SourceLinkDropKind | null {
    const mod = evt.ctrlKey || evt.metaKey;
    if (!evt.shiftKey && !mod && !evt.altKey) return "link";
    if (evt.shiftKey && !mod && !evt.altKey) return "footnote";
    if (mod && !evt.shiftKey && !evt.altKey) return "readable";
    if (evt.altKey && !evt.shiftKey && !mod) return "bibliography";
    return null;
}

export function parseSourceLinksPayload(raw: string): SourceLinksPayload | null {
    try {
        const parsed = JSON.parse(raw) as Partial<SourceLinksPayload> | null;
        if (parsed?.type !== "zotflow-source-links") return null;
        if (!Array.isArray(parsed.items)) return null;
        const items = parsed.items
            .filter(
                (item) =>
                    typeof item?.libraryID === "number" &&
                    typeof item.key === "string",
            )
            .map((item) => ({
                libraryID: item.libraryID,
                key: item.key,
                ...(typeof item.label === "string" && item.label ? { label: item.label } : {}),
                ...(typeof item.link === "string" && item.link ? { link: item.link } : {}),
            }));
        return items.length ? { type: "zotflow-source-links", items } : null;
    } catch {
        return null;
    }
}

/**
 * How the line the links are dropped into goes on: its quote markers and
 * indentation, and its list marker if it is a list item.
 */
function continuation(line: string): (index: number) => string {
    const match =
        /^((?:\s*>)*\s*)(?:([-*+])|(\d+)([.)]))(\s+)(\[.\]\s+)?/.exec(line);
    if (!match) {
        // No list: only quote markers and indentation carry over.
        const lead = /^((?:\s*>)*\s*)/.exec(line)?.[1] ?? "";
        return () => lead;
    }
    const [, lead = "", bullet, number, delimiter = ".", gap = " ", task] = match;
    const box = task ? "[ ] " : "";
    if (bullet) return () => `${lead}${bullet}${gap}${box}`;
    const first = Number.parseInt(number ?? "1", 10);
    return (index) => `${lead}${first + index}${delimiter}${gap}${box}`;
}

/**
 * What to insert for `links` dropped into `line`: the first link goes where
 * the drop is, the others on new lines after that line.
 */
export function planLinkDrop(
    line: string,
    links: string[],
): { atCursor: string; afterLine: string } {
    const [first = "", ...rest] = links;
    const prefix = continuation(line);
    return {
        atCursor: first,
        afterLine: rest.map((link, i) => `\n${prefix(i + 1)}${link}`).join(""),
    };
}

/** The link to an item's source note, creating the note if it has none yet. */
async function sourceNoteLink(
    item: { libraryID: number; key: string },
    sourcePath: string,
    // ZotFlow Evo: the link's text (a readable link).
    alias?: string,
): Promise<string | null> {
    let path = services.indexService.getFileByKey(item.key)?.path;
    if (!path) {
        const { workerBridge } = await import("bridge");
        path = await workerBridge.libraryNote.ensureNotePath(
            item.libraryID,
            item.key,
        );
    }
    if (!path) return null;
    const file = services.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
        // As the user's settings write links (wikilink or markdown, path form).
        return services.app.fileManager.generateMarkdownLink(file, sourcePath, undefined, alias);
    }
    // Just created and not in the vault's index yet.
    return `[[${path.replace(/\.md$/i, "")}${alias ? `|${alias}` : ""}]]`;
}

/**
 * Handle the drop of items dragged out of the library browser. Returns false
 * when the drop is not one (or a modifier key asks for a citation format).
 */
export function handleSourceLinkDrop(
    evt: DragEvent,
    editor: Editor,
    info: MarkdownView | MarkdownFileInfo,
): boolean {
    if (evt.defaultPrevented) return false;
    const kind = sourceLinkDropKind(evt);
    if (!kind) return false;
    const raw = evt.dataTransfer?.getData(ZOTFLOW_SOURCE_LINKS_MIME);
    const payload = raw ? parseSourceLinksPayload(raw) : null;
    if (!payload) return false;
    // A drag carrying a citation of its own (the sidebar's item tree) keeps
    // the citation formats for the keys.
    if (kind !== "link" && evt.dataTransfer?.getData(ZOTFLOW_CITATION_MIME)) return false;

    // ZotFlow Evo: a bibliography or a footnote cites the items with a
    // source note; a drop of only files (a standalone PDF, an image) inserts
    // their links whatever key is held.
    const sources = payload.items.filter((item) => !item.link);
    if (kind === "bibliography" && sources.length) {
        evt.preventDefault();
        dropAsBibliography(editor, takeDropPosition(evt, editor), sources);
        return true;
    }

    if (kind === "footnote" && sources.length) {
        // Without numbered footnotes: left to the citation formats.
        if (!services.settings.evoFootnotes) return false;
        evt.preventDefault();
        dropAsFootnote(editor, takeDropPosition(evt, editor), sources);
        return true;
    }

    evt.preventDefault();
    const pos = takeDropPosition(evt, editor);
    const baselineDoc = editor.getValue();
    const sourcePath = info.file?.path ?? "";

    (async () => {
        const links: string[] = [];
        let failed = 0;
        for (const item of payload.items) {
            if (item.link) {
                links.push(item.link);
                continue;
            }
            try {
                const link = await sourceNoteLink(
                    item,
                    sourcePath,
                    kind === "readable" ? item.label : undefined,
                );
                if (link) links.push(link);
                else failed += 1;
            } catch (error) {
                failed += 1;
                services.logService.error(
                    `Failed to link the source note of ${item.libraryID}/${item.key}`,
                    "EvoLinkDrop",
                    error,
                );
            }
        }
        if (failed) {
            services.notificationService.notify(
                "warning",
                failed === 1
                    ? "One item has no source note and could not get one."
                    : `${failed} items have no source note and could not get one.`,
            );
        }
        if (!links.length) return;

        // The notes may have been created meanwhile; if this note changed,
        // insert where the cursor is now.
        const at = editor.getValue() === baselineDoc ? pos : editor.getCursor();
        insertLines(editor, at, links);
    })().catch((error) => {
        services.logService.error(
            "Failed to insert source note links",
            "EvoLinkDrop",
            error,
        );
        services.notificationService.notify(
            "error",
            "Could not insert the links.",
        );
    });
    return true;
}

/** Puts `lines` at `pos`: the first there, the others on lines of their own after it (as links). */
function insertLines(editor: Editor, pos: EditorPosition, lines: string[]): void {
    const plan = planLinkDrop(editor.getLine(pos.line), lines);
    editor.replaceRange(plan.atCursor, pos);
    const lineEnd = { line: pos.line, ch: editor.getLine(pos.line).length };
    editor.replaceRange(plan.afterLine, lineEnd);
    const end = editor.posToOffset(lineEnd) + plan.afterLine.length;
    editor.setCursor(editor.offsetToPos(end));
}

/**
 * ZotFlow Evo: items dropped with Alt — their bibliography entries as plain
 * text in the active citation style, one per line, in the style's order.
 */
function dropAsBibliography(
    editor: Editor,
    pos: EditorPosition,
    items: SourceLinksPayload["items"],
): void {
    const baselineDoc = editor.getValue();
    (async () => {
        const { workerBridge } = await import("bridge");
        const entries = (
            await workerBridge.libraryTemplate.renderBibliographyText(
                items.map(({ libraryID, key }) => ({ libraryID, key })),
            )
        )
            .map((entry) => entry.replace(/\s+/g, " ").trim())
            .filter(Boolean);
        if (!entries.length) {
            services.notificationService.notify("warning", "Could not make a bibliography of the items.");
            return;
        }
        const at = editor.getValue() === baselineDoc ? pos : editor.getCursor();
        insertLines(editor, at, entries);
    })().catch((error) => {
        services.logService.error("Failed to insert the bibliography", "EvoLinkDrop", error);
        services.notificationService.notify("error", "Could not insert the bibliography.");
    });
}

/**
 * ZotFlow Evo: items dropped with Shift — one numbered footnote at the drop
 * citing them all (`[^1]: [@a; @b]`), numbered and placed as any other
 * (right after a citation footnote: the works join it).
 */
function dropAsFootnote(
    editor: Editor,
    pos: EditorPosition,
    items: SourceLinksPayload["items"],
): void {
    const baselineDoc = editor.getValue();
    (async () => {
        const results: CitationResult[] = [];
        for (const item of items) {
            const result = await services.citationService.resolve(item, "footnote");
            if (result?.evoCite) results.push(result);
        }
        const first = results[0];
        if (!first) {
            services.notificationService.notify("warning", "Could not cite the items.");
            return;
        }
        const cites: ClusterItem[] = results.map((r) => r.evoCite!);
        const combined: CitationResult = {
            ...first,
            footnoteDef: `${first.citation}: ${formatCluster(cites)}`,
            evoCite: cites[0],
            evoCites: cites,
        };
        const at = editor.getValue() === baselineDoc ? pos : editor.getCursor();
        insertCitationResult(editor, at, combined);
    })().catch((error) => {
        services.logService.error("Failed to insert the citation footnote", "EvoLinkDrop", error);
        services.notificationService.notify("error", "Could not insert the footnote.");
    });
}
