import { ItemView } from "obsidian";
import * as React from "react";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { services } from "services/services";
import { ZOTERO_NOTE_ICON } from "ui/icons";
import { revealInLibrary } from "ui/evo-library/actions";
import { ZoteroNote, useNoteMeta } from "./ZoteroNote";

import type { App, ViewStateResult, WorkspaceLeaf } from "obsidian";
import type { Root } from "react-dom/client";
import type { EditedNote } from "./zotero-note-editor";

export const NOTE_EDITOR_VIEW_TYPE = "zotflow-note-editor-view";

interface NoteEditorState extends Record<string, unknown> {
    libraryID: number;
    noteKey: string;
}

/** The note in a tab: its header follows the note the editor edits. */
function NoteTab({
    app,
    libraryID,
    noteKey,
    onNote,
}: {
    app: App;
    libraryID: number;
    noteKey: string;
    onNote: (note: EditedNote) => void;
}) {
    // The editor stays on its note; after "save as a new note" it edits
    // that one, and the header follows.
    const [shownKey, setShownKey] = useState(noteKey);
    const meta = useNoteMeta(libraryID, shownKey);
    return (
        <ZoteroNote
            app={app}
            variant="tab"
            libraryID={libraryID}
            noteKey={noteKey}
            meta={meta}
            onNote={(note) => {
                setShownKey(note.key);
                onNote(note);
            }}
            onShowInCollection={(collectionKey) =>
                void revealInLibrary(app, libraryID, collectionKey, shownKey)
            }
            onShowParent={(parentKey) =>
                void revealInLibrary(app, libraryID, null, parentKey)
            }
        />
    );
}

/**
 * A Zotero note in a tab of its own (`ZoteroNote`): its header, then the
 * note in live preview, the first line its title. The tab shows the Zotero
 * note icon and the note's title.
 */
export class NoteEditorView extends ItemView {
    private root: Root | null = null;
    private note: { libraryID: number; noteKey: string } | null = null;
    private title = "";

    constructor(leaf: WorkspaceLeaf) {
        super(leaf);
    }

    getViewType() {
        return NOTE_EDITOR_VIEW_TYPE;
    }

    getDisplayText() {
        const base = this.title || "Zotero note";
        return this.isReadOnly() ? `${base} (read only)` : base;
    }

    getIcon() {
        return ZOTERO_NOTE_ICON;
    }

    async onOpen() {
        this.contentEl.addClass("zotflow-evo-view", "zotflow-note-view");
        this.root = createRoot(this.contentEl);
        this.render();
    }

    async setState(
        state: NoteEditorState,
        result: ViewStateResult,
    ): Promise<void> {
        if (state.libraryID && state.noteKey) {
            const same =
                this.note?.libraryID === state.libraryID &&
                this.note.noteKey === state.noteKey;
            if (!same) {
                this.note = {
                    libraryID: state.libraryID,
                    noteKey: state.noteKey,
                };
                this.title = "";
                this.updateTitle();
                this.render();
            }
        }
        return super.setState(state, result);
    }

    getState(): NoteEditorState {
        return {
            libraryID: this.note?.libraryID ?? 0,
            noteKey: this.note?.noteKey ?? "",
        };
    }

    private render() {
        if (!this.root || !this.note) return;
        const { libraryID, noteKey } = this.note;
        this.root.render(
            <NoteTab
                key={`${libraryID}:${noteKey}`}
                app={this.app}
                libraryID={libraryID}
                noteKey={noteKey}
                onNote={(note) => this.onNote(note)}
            />,
        );
    }

    /** The note's title changed, or the editor moved to another note. */
    private onNote(note: EditedNote) {
        this.title = note.title;
        if (this.note && note.key !== this.note.noteKey) {
            // Saved as a new note: the tab now stands for that one. Not
            // rendered again: the editor already edits it.
            this.note = { libraryID: note.libraryID, noteKey: note.key };
            this.app.workspace.requestSaveLayout();
        }
        this.updateTitle();
    }

    /** True when this note's library cannot be edited here. */
    private isReadOnly(): boolean {
        if (!this.note) return false;
        return !services.libraryCache.canEditNotes(this.note.libraryID);
    }

    private updateTitle() {
        const title = this.getDisplayText();
        this.containerEl
            .getElementsByClassName("view-header-title")[0]
            ?.setText(title);
        this.leaf.tabHeaderInnerTitleEl?.setText(title);
    }

    async onClose() {
        this.root?.unmount();
        this.root = null;
    }
}
