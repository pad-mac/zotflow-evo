import { workerBridge } from "bridge";
import { services } from "services/services";
import { matchLeadingNoteMeta, stripLeadingNoteMeta } from "utils/note-meta";
import { fireAndForgetIn } from "utils/fire-and-forget";
import {
    createEmbeddableMarkdownEditor,
    type EmbeddableMarkdownEditor,
} from "ui/editor/markdown-editor";
import {
    promptNoteGone,
    registerNoteTextSource,
} from "ui/modals/note-gone-modal";
import { noteTitleExtension } from "./note-title-extension";

import type { App } from "obsidian";

const ff = fireAndForgetIn("ZoteroNoteEditor");

/** The note an editor edits. */
export interface EditedNote {
    libraryID: number;
    key: string;
    /** Its parent item's key ("" for a standalone note). */
    parentKey: string;
    title: string;
}

export interface ZoteroNoteEditorOptions {
    /**
     * The note shown, once it is loaded and whenever its title changes;
     * also when the editor moves to another note (its text saved as a new
     * note after Zotero deleted it).
     */
    onNote?: (note: EditedNote) => void;
    /** The note is not in the library (it never loads). */
    onMissing?: () => void;
    /** Text limited to Obsidian's readable line width. */
    readableLineLength?: boolean;
}

/**
 * Live-preview markdown editing of one Zotero note, in `host`: the note's
 * markdown (its HTML converted, `ItemNoteService.getNoteAsMarkdown`), the
 * first line shown as its title (`note-title-extension.ts`). Every edit goes
 * to the worker's edit queue, which writes it into the note (marked for
 * upload, so it syncs like an edit in Zotero) once the user pauses.
 *
 * Used by the note tab (`NoteEditorView`) and the library's item pane;
 * both can show one note at once, and each follows the other's edits.
 */
export class ZoteroNoteEditor {
    private note: EditedNote | null = null;
    private editor: EmbeddableMarkdownEditor | null = null;
    /** The `<!-- ZF_NOTE_META … -->` line, kept out of the editor and put back on save. */
    private metaLine = "";
    /** A replacement from the note is being applied: not an edit to send. */
    private applying = false;
    private disposed = false;
    private offs: (() => void)[] = [];
    /** Refreshes run one after another. */
    private refreshing: Promise<void> = Promise.resolve();

    constructor(
        private app: App,
        private host: HTMLElement,
        private libraryID: number,
        private noteKey: string,
        private options: ZoteroNoteEditorOptions = {},
    ) {}

    /** Loads the note and shows it. */
    async open(): Promise<void> {
        const item = await workerBridge.dbHelper.getItem(
            this.libraryID,
            this.noteKey,
        );
        if (this.disposed) return;
        if (!item || item.itemType !== "note") {
            services.logService.warn(
                `Note ${this.noteKey} not found or not a note`,
                "ZoteroNoteEditor",
            );
            this.options.onMissing?.();
            return;
        }
        this.note = {
            libraryID: item.libraryID,
            key: item.key,
            parentKey: item.parentItem ?? "",
            title: item.title,
        };
        const markdown = await workerBridge.itemNote.getNoteAsMarkdown(
            item.libraryID,
            item.key,
        );
        if (this.disposed) return;
        this.mount(markdown);
        this.subscribe();
        this.options.onNote?.({ ...this.note });
    }

    destroy(): void {
        this.disposed = true;
        for (const off of this.offs) off();
        this.offs = [];
        this.editor?.destroy();
        this.editor = null;
        this.host.empty();
    }

    /** Whether this library's notes can be edited here. */
    private readOnly(): boolean {
        return !services.libraryCache.canEditNotes(this.libraryID);
    }

    private mount(markdown: string) {
        this.metaLine = matchLeadingNoteMeta(markdown)?.raw ?? "";
        this.host.empty();
        const editable = !this.readOnly();
        this.editor = createEmbeddableMarkdownEditor(this.app, this.host, {
            value: stripLeadingNoteMeta(markdown),
            readableLineLength: this.options.readableLineLength ?? true,
            readOnly: !editable,
            placeholder: editable ? "Title" : "",
            cls: "zotflow-note-editor",
            extensions: [noteTitleExtension()],
            onChange: () => this.send(),
        });
    }

    /** The text as it would be saved: the meta line and the editor's text. */
    private currentContent(): string {
        return this.metaLine + (this.editor?.value ?? "");
    }

    /** Hands the text to the worker's edit queue (written once the user pauses). */
    private send() {
        const note = this.note;
        if (this.applying || !note || !this.editor || this.readOnly()) return;
        workerBridge.editQueue
            .submitNote(
                note.libraryID,
                note.key,
                this.currentContent(),
                "note-view",
                note.parentKey,
                note.parentKey,
            )
            .catch((e: unknown) =>
                services.logService.error(
                    "Failed to send the note to the worker",
                    "ZoteroNoteEditor",
                    e,
                ),
            );
    }

    private subscribe() {
        const shows = (libraryID: number, noteKey: string) =>
            this.note?.libraryID === libraryID && this.note.key === noteKey;
        const hub = services.eventHub;
        this.offs = [
            // A gone note's prompt reads the text from here, and once it is
            // saved as a new note, editing continues there.
            registerNoteTextSource({
                text: (libraryID, noteKey) =>
                    shows(libraryID, noteKey) ? this.currentContent() : null,
                saved: (libraryID, noteKey, newKey) => {
                    if (!shows(libraryID, noteKey)) return;
                    ff(this.switchTo(newKey), "Failed to open the new note");
                },
            }),
            // Written by a sync, a source note's region, or another editor
            // of this note (the tab and the item pane): shown here too.
            hub.syncFinished.subscribe((task) => {
                if (task.status !== "completed") return;
                const libraryID = task.input?.["libraryId"] as
                    number | undefined;
                if (libraryID !== undefined && libraryID !== this.libraryID) {
                    return;
                }
                this.refresh();
            }),
            hub.noteChangedByEditor.subscribe((libraryID, noteKey) => {
                if (shows(libraryID, noteKey)) this.refresh();
            }),
            hub.noteChangedByNoteView.subscribe((libraryID, noteKey) => {
                if (shows(libraryID, noteKey)) this.refresh();
            }),
        ];
    }

    private refresh() {
        this.refreshing = this.refreshing
            .then(() => this.refreshNow())
            .catch((e: unknown) =>
                services.logService.error(
                    "Failed to refresh the note",
                    "ZoteroNoteEditor",
                    e,
                ),
            );
    }

    /**
     * Shows what the note holds now, if that is not what the editor already
     * says (see `ItemNoteService.noteState`): its own writes and a sync that
     * changed nothing leave the text, and the cursor, where they are.
     */
    private async refreshNow() {
        const note = this.note;
        if (!note || !this.editor || this.disposed) return;
        // This note's waiting edits first: they are newer than what is stored.
        await workerBridge.editQueue.flushFor(note.libraryID, note.parentKey);
        if (this.disposed || this.note !== note) return;
        const shown = this.currentContent();
        const state = await workerBridge.itemNote.noteState(
            note.libraryID,
            note.key,
            shown,
            note.parentKey,
        );
        if (this.disposed || this.note !== note) return;
        if (state.status === "gone") {
            // Deleted in Zotero: the text stays, and the user is asked to
            // save it as a new note (see `subscribe`).
            promptNoteGone({
                libraryID: note.libraryID,
                noteKey: note.key,
                parentKey: state.parentKey,
                parentExists: state.parentExists,
                content: shown,
            });
            return;
        }
        if (
            state.status === "changed" &&
            // Typed meanwhile: that edit is newer, and is on its way.
            this.currentContent() === shown
        ) {
            this.metaLine = matchLeadingNoteMeta(state.markdown)?.raw ?? "";
            this.replace(stripLeadingNoteMeta(state.markdown));
        }
        if (state.title !== note.title) {
            note.title = state.title;
            this.options.onNote?.({ ...note });
        }
    }

    /** Puts the note's text in the editor, keeping the cursor where it can. */
    private replace(text: string) {
        const editor = this.editor;
        if (!editor || editor.value === text) return;
        const view = editor.activeCM;
        const { anchor, head } = view.state.selection.main;
        const end = text.length;
        this.applying = true;
        try {
            view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: text },
                selection: {
                    anchor: Math.min(anchor, end),
                    head: Math.min(head, end),
                },
            });
        } finally {
            this.applying = false;
        }
    }

    /** Edits continue on `newKey`, the note the text was saved as. */
    private async switchTo(newKey: string) {
        const item = await workerBridge.dbHelper.getItem(
            this.libraryID,
            newKey,
        );
        if (this.disposed || !item || item.itemType !== "note") return;
        this.noteKey = newKey;
        this.note = {
            libraryID: item.libraryID,
            key: item.key,
            parentKey: item.parentItem ?? "",
            title: item.title,
        };
        this.options.onNote?.({ ...this.note });
    }
}
