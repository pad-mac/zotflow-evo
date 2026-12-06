import { db } from "db/db";
import {
    createLocalItems,
    deleteLocalItems,
    mutateItem,
    newLocalItem,
} from "db/mutate";
import { ZotFlowError, ZotFlowErrorCode } from "utils/error";
import {
    zotflowToZoteroLinks,
    zoteroToZotflowLinks,
} from "worker/convert/note-links";
import { createDbNoteLinkResolver } from "./note-link-resolver";

import type { IDBZoteroItem } from "types/db-schema";
import type { NoteData } from "types/zotero-item";
import type { IParentProxy } from "bridge/types";
import type { ConvertService } from "./convert";
import type { LibraryNoteService } from "./library-note";
import type { ZotFlowSettings } from "settings/types";

/**
 * What happened to a note edit. `gone`: the note no longer exists (deleted in
 * Zotero and removed by a sync, or deleted elsewhere) — the caller must keep
 * the user's text and offer to save it as a new note (`saveAsNewNote`).
 */
export type NoteSaveResult =
    | { status: "saved" }
    | { status: "gone"; parentKey: string; parentExists: boolean };

/**
 * What the stored note holds, against an editor's text (`noteState`).
 * `same`: the text converts to the stored note — nothing new to show.
 * `changed`: the stored note says something else (`markdown`, meta line
 * included). `gone`: as in `NoteSaveResult`.
 */
export type NoteState =
    | { status: "same"; title: string }
    | { status: "changed"; title: string; markdown: string }
    | { status: "gone"; parentKey: string; parentExists: boolean };

/**
 * CRUD service for Zotero **child note items** (the note items attached to
 * parent items inside a Zotero library).
 *
 * Separated from `LibraryNoteService` (which manages Obsidian source notes
 * rendered from templates) because the two operate on different data:
 *   - ItemNoteService  → IDB `items` table (itemType "note")
 *   - LibraryNoteService → Obsidian vault files
 */
export class ItemNoteService {
    constructor(
        private settings: ZotFlowSettings,
        private parentHost: IParentProxy,
        private convertService: ConvertService,
        private sourceNoteService: LibraryNoteService,
    ) {}

    updateSettings(newSettings: ZotFlowSettings) {
        this.settings = newSettings;
    }

    /**
     * Return the content of a Zotero child note as Markdown.
     */
    async getNoteAsMarkdown(
        libraryID: number,
        noteKey: string,
    ): Promise<string> {
        const item = await db.items.get([libraryID, noteKey]);

        if (!item || item.itemType !== "note") {
            this.parentHost.log(
                "warn",
                `getNoteAsMarkdown: item ${noteKey} not found or not a note`,
                "ItemNoteService",
            );
            return "";
        }

        const html: string = item.raw.data.note ?? "";
        if (!html.trim()) return "";

        const vaultConfig = await this.parentHost.getVaultConfig();
        let md = await this.convertService.html2md(html, {
            annotationImageFolder:
                this.settings.annotationImageFolder.replace(/\/$/, "") ||
                undefined,
            strictLineBreaks: vaultConfig.strictLineBreaks,
            // Always on: display-only anchors, unconditionally stripped
            // on save — there is no risk for a setting to guard.
            linkCitationSpans: true,
            // Shown as a whole note (the note editor), where leading `---`
            // lines are frontmatter.
            frontmatter: true,
        });

        // Display native zotero:// links as ZotFlow links. Markdown-side on
        // purpose: single-param zotero links pass the markdown serializer
        // unescaped, and the multi-param zotflow links we emit here never
        // go through a serializer again (see note-links.ts).
        if (this.settings.convertNoteLinks) {
            md = await zoteroToZotflowLinks(md, createDbNoteLinkResolver());
        }
        return md;
    }

    /**
     * Whether the stored note still says what an editor shows (`shown`, the
     * editor's text with its meta line): `same` when the text would be
     * stored as the note is, or the note reads back as the text. So an
     * editor is refreshed only when the note holds something its text does
     * not — never for its own writes, and never to re-spell what the user
     * typed (`-` bullets as `*`).
     */
    async noteState(
        libraryID: number,
        noteKey: string,
        shown: string,
        parentKeyHint = "",
    ): Promise<NoteState> {
        const item = await db.items.get([libraryID, noteKey]);
        if (!item || item.itemType !== "note") {
            return this.gone(libraryID, parentKeyHint);
        }
        const stored: string = item.raw.data.note ?? "";
        if ((await this.noteHtml(shown, true)) === stored) {
            return { status: "same", title: item.title };
        }
        // Written elsewhere (Zotero spells its HTML its own way): the same
        // when it reads back as the editor's text.
        const markdown = await this.getNoteAsMarkdown(libraryID, noteKey);
        return markdown === shown
            ? { status: "same", title: item.title }
            : { status: "changed", title: item.title, markdown };
    }

    /**
     * Create a new empty child note under a parent item and persist it to IDB
     * with `syncStatus: "created"` so the next sync pushes it to Zotero.
     *
     * Returns the generated key for opening the note in the preview view.
     */
    async createChildNote(
        libraryID: number,
        parentKey: string,
    ): Promise<string> {
        const parentItem = await db.items.get([libraryID, parentKey]);
        if (!parentItem) {
            throw new ZotFlowError(
                ZotFlowErrorCode.RESOURCE_MISSING,
                "ItemNoteService",
                `Parent item ${parentKey} not found in library ${libraryID}`,
            );
        }

        // Zotero only allows child notes under regular items. Guarding here
        // covers every entry point (tree view, command palette, file menu).
        if (
            ["attachment", "note", "annotation"].includes(parentItem.itemType)
        ) {
            throw new ZotFlowError(
                ZotFlowErrorCode.UNKNOWN,
                "ItemNoteService",
                `Cannot create a child note under a ${parentItem.itemType} item`,
            );
        }

        const key = await this.createNote(
            libraryID,
            parentKey,
            "",
            parentItem.raw.library,
        );

        this.parentHost.log(
            "info",
            `Created child note ${key} under ${parentKey}`,
            "ItemNoteService",
        );

        // A new node: the tree is rebuilt.
        this.parentHost.emit("treeChanged");
        this.parentHost.emit(
            "noteChangedByNoteView",
            libraryID,
            key,
            parentKey,
        );

        return key;
    }

    /** Stores a new note (`parentKey` "" for a standalone note) and returns its key. */
    private async createNote(
        libraryID: number,
        parentKey: string,
        html: string,
        library: IDBZoteroItem<NoteData>["raw"]["library"],
    ): Promise<string> {
        const key = this.generateTempKey();
        const now = new Date().toISOString().split(".")[0] + "Z";
        const newItem: IDBZoteroItem<NoteData> = newLocalItem(
            {
                key,
                version: 0,
                library,
                links: {},
                meta: { numChildren: 0 },
                data: {
                    key,
                    itemType: "note",
                    ...(parentKey ? { parentItem: parentKey } : {}),
                    note: html,
                    relations: {},
                    dateAdded: now,
                    dateModified: now,
                    tags: [],
                    deleted: false,
                    version: 0,
                } as unknown as NoteData,
            },
            libraryID,
            "push",
        );
        await createLocalItems(libraryID, [
            newItem,
        ]);
        return key;
    }

    /**
     * Markdown from the editor → the note HTML stored in Zotero.
     * `wholeNote`: the text is a whole note as the note editor shows it, so
     * leading `---` lines are frontmatter; a source note's region is not.
     */
    private async noteHtml(content: string, wholeNote: boolean): Promise<string> {
        const vaultConfig = await this.parentHost.getVaultConfig();
        let html = await this.convertService.md2html(content, {
            strictLineBreaks: vaultConfig.strictLineBreaks,
            frontmatter: wholeNote,
        });
        // Canonical storage keeps native zotero:// links so the note
        // navigates with Zotero's reader after sync.
        if (this.settings.convertNoteLinks) {
            html = await zotflowToZoteroLinks(html, createDbNoteLinkResolver());
        }
        return html;
    }

    /**
     * Saves text whose note is gone (see `NoteSaveResult`) as a new note:
     * under `parentKey` if that item still exists, otherwise standalone.
     *
     * @returns the new note's key.
     */
    async saveAsNewNote(
        libraryID: number,
        parentKey: string,
        content: string,
    ): Promise<string> {
        const parent = parentKey
            ? await db.items.get([libraryID, parentKey])
            : undefined;
        const usable =
            parent &&
            !["attachment", "note", "annotation"].includes(parent.itemType);
        const library =
            parent?.raw.library ??
            (await this.anyLibraryStub(libraryID));
        const key = await this.createNote(
            libraryID,
            usable ? parentKey : "",
            // Most often the note editor's text, a whole note.
            await this.noteHtml(content, true),
            library,
        );
        this.parentHost.log(
            "info",
            `Saved the text of a deleted note as ${key}`,
            "ItemNoteService",
        );
        this.parentHost.emit("treeChanged");
        this.parentHost.emit(
            "noteChangedByNoteView",
            libraryID,
            key,
            usable ? parentKey : "",
        );
        // The parent's source note shows the new note in place of the gone
        // one; an editor open on it then edits the new note.
        if (usable) {
            this.sourceNoteService
                .triggerUpdate(
                    libraryID,
                    parentKey,
                    { forceUpdateContent: true, forceUpdateImages: false },
                    false,
                )
                .catch((e) =>
                    this.parentHost.log(
                        "error",
                        "Failed to update the source note after saving a new note",
                        "ItemNoteService",
                        e,
                    ),
                );
        }
        return key;
    }

    /** The `library` block of an item payload, for a note with no parent to copy it from. */
    private async anyLibraryStub(
        libraryID: number,
    ): Promise<IDBZoteroItem<NoteData>["raw"]["library"]> {
        const lib = await db.libraries.get(libraryID);
        return {
            type: lib?.type ?? "user",
            id: libraryID,
            name: lib?.name ?? "",
            links: {},
        };
    }

    /**
     * Update the content of a Zotero child note item in IDB.
     * Marks the item dirty (see `applyLocalEdit`) so the next sync pushes it to Zotero.
     *
     * @param origin — `"editor"` when called from the source-note editable
     *   region (skips re-rendering the source note to avoid a circular
     *   overwrite); `"note-view"` when called from the standalone
     *   NotePreviewView (triggers a debounced source-note re-render).
     */
    async updateNoteContent(
        libraryID: number,
        noteKey: string,
        content: string,
        origin: "editor" | "note-view" = "note-view",
        parentKeyHint = "",
    ): Promise<NoteSaveResult> {
        const item = await db.items.get([libraryID, noteKey]);

        if (!item || item.itemType !== "note") {
            this.parentHost.log(
                "warn",
                `updateNoteContent: note ${noteKey} is gone; the text was not saved to it`,
                "ItemNoteService",
            );
            return this.gone(libraryID, parentKeyHint);
        }

        const noteHtmlContent = await this.noteHtml(
            content,
            origin === "note-view",
        );

        // Nothing changed (an edit typed and undone, a flush of text already
        // written): no write, so the note is not marked for upload again.
        const current = await db.items.get([libraryID, noteKey]);
        if (current?.itemType === "note" && current.raw.data.note === noteHtmlContent) {
            return { status: "saved" };
        }

        // The conversion above is async, so the row is re-read inside the
        // write transaction rather than written back from `item`.
        const updated = await mutateItem(libraryID, noteKey, "note", (data) => {
            data.note = noteHtmlContent;
        });
        if (!updated) {
            this.parentHost.log(
                "warn",
                `updateNoteContent: note ${noteKey} disappeared during the edit`,
                "ItemNoteService",
            );
            return this.gone(libraryID, item.parentItem);
        }

        this.parentHost.log(
            "debug",
            `Updated note content for ${noteKey}`,
            "ItemNoteService",
        );

        // The tree shows the note's first line: patch that one node.
        this.parentHost.emit("treeChanged", { libraryID, keys: [noteKey] });
        // Notify main thread so the note views can react
        if (origin === "editor") {
            this.parentHost.emit(
                "noteChangedByEditor",
                libraryID,
                noteKey,
                item.parentItem,
            );
        } else {
            this.parentHost.emit(
                "noteChangedByNoteView",
                libraryID,
                noteKey,
                item.parentItem,
            );
        }

        // Re-render the parent source note only when the edit comes from the
        // standalone NotePreviewView.  When the edit originates from the
        // source-note editable region itself, re-rendering would overwrite
        // what the user just typed (circular).
        if (origin === "note-view" && item.parentItem) {
            this.sourceNoteService
                .triggerUpdate(
                    libraryID,
                    item.parentItem,
                    { forceUpdateContent: true, forceUpdateImages: false },
                    true,
                )
                .catch((e) =>
                    this.parentHost.log(
                        "error",
                        `Failed to trigger source note update after note edit`,
                        "ItemNoteService",
                        e,
                    ),
                );
        }
        return { status: "saved" };
    }

    private async gone(
        libraryID: number,
        parentKey: string,
    ): Promise<Extract<NoteSaveResult, { status: "gone" }>> {
        const parentExists =
            !!parentKey && !!(await db.items.get([libraryID, parentKey]));
        return { status: "gone", parentKey, parentExists };
    }

    /** Generate a temporary 8-character alphanumeric key for locally-created items. */
    private generateTempKey(): string {
        let len = 8;
        let allowedKeyChars = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";

        let randomstring = "";
        for (let i = 0; i < len; i++) {
            let rnum = Math.floor(Math.random() * allowedKeyChars.length);
            randomstring += allowedKeyChars.substring(rnum, rnum + 1);
        }
        return randomstring;
    }

    /**
     * Delete or soft-trash a child note.
     */
    async deleteNote(libraryID: number, noteKey: string): Promise<void> {
        const item = await db.items.get([libraryID, noteKey]);
        if (!item || item.itemType !== "note") return;

        // Moves the note to Zotero's trash (`trashed` follows `deleted`); a
        // note Zotero never received is simply removed.
        const { removed } = await deleteLocalItems(libraryID, [noteKey]);

        this.parentHost.log(
            "info",
            `Deleted note ${noteKey} (${removed.length > 0 ? "hard" : "soft"})`,
            "ItemNoteService",
        );
    }
}
