import { EventBus } from "services/event-bus";

import type { ITaskInfo } from "types/tasks";

/**
 * Main-thread data-change events: "this data changed, refresh what shows
 * it". Each field is one event type. The hub holds no state and depends on
 * no service; emitters and subscribers find it through the ServiceLocator.
 */
export class EventHub {
    /** Fires when an annotation is created/updated/deleted (from editor or reader). */
    public readonly annotationChanged = new EventBus<
        [libraryID: number, annotationKey: string, parentItemKey: string]
    >();

    /** Fires when a LOCAL attachment's annotation is edited from the source-note editable region. */
    public readonly localAnnotationChanged = new EventBus<
        [attachmentPath: string, annotationId: string]
    >();

    /** Fires when a child note is created or updated from the source-note editable region. */
    public readonly noteChangedByEditor = new EventBus<
        [libraryID: number, noteKey: string, parentItemKey: string]
    >();

    /** Fires when a child note is created or updated from the standalone NotePreviewView. */
    public readonly noteChangedByNoteView = new EventBus<
        [libraryID: number, noteKey: string, parentItemKey: string]
    >();

    /**
     * Fires when the tree data should be refreshed. With a change, only those
     * items' fields changed (names, tags, sync status) and the tree is
     * patched; without one (e.g. an item deleted) it is rebuilt.
     */
    public readonly treeChanged = new EventBus<[change?: TreeChange]>();

    /**
     * Fires when an edit reaches a note deleted in Zotero (and removed by a
     * sync): its text is offered to be saved as a new note.
     */
    public readonly noteGone = new EventBus<[note: NoteGoneEvent]>();

    /**
     * Fires once when a sync task reaches a terminal state (completed,
     * failed or cancelled). `task.input.libraryId`, when present, names the
     * only library the sync covered.
     */
    public readonly syncFinished = new EventBus<[task: ITaskInfo]>();

    /**
     * ZotFlow Evo (fork): what collections hold changed — items added or
     * removed (top-level, not trashed), or the collection itself renamed,
     * moved, created, trashed or deleted. From the worker's database hooks
     * (`worker/services/evo-collection-watch.ts`); passed on to other
     * plugins by `services/evo-api.ts`.
     */
    public readonly collectionsChanged = new EventBus<
        [changes: CollectionChange[]]
    >();

    /**
     * ZotFlow Evo (beta.38): an attachment was opened, and its time of
     * reading recorded (Recently Read, the "Last read" column).
     */
    public readonly itemRead = new EventBus<
        [libraryID: number, key: string]
    >();

    /** ZotFlow Evo (beta.38): the settings were saved (views that show a setting re-read it). */
    public readonly settingsSaved = new EventBus<[]>();
}

/** One collection whose contents or own fields changed. */
export interface CollectionChange {
    libraryID: number;
    collectionKey: string;
    /** Item keys that came into the collection. */
    added: string[];
    /** Item keys that left it (removed, trashed or deleted). */
    removed: string[];
    /** The collection itself was created, renamed, moved, trashed or deleted. */
    collectionChanged: boolean;
}

/** An edit that reached a note no longer in the database. */
export interface NoteGoneEvent {
    libraryID: number;
    noteKey: string;
    parentKey: string;
    parentExists: boolean;
    /** The text that could not be saved. */
    content: string;
}

/** Items whose fields changed without changing the tree's shape. */
export interface TreeChange {
    libraryID: number;
    keys: string[];
}

/** The argument tuple of an EventHub event. */
export type EventArgs<K extends keyof EventHub> =
    EventHub[K] extends EventBus<infer A> ? A : never;

/**
 * The EventHub events the worker raises through `ParentHost.emit`. The
 * rest originate on the main thread.
 */
export type WorkerEventName =
    | "annotationChanged"
    | "noteChangedByEditor"
    | "noteChangedByNoteView"
    | "treeChanged"
    | "noteGone"
    | "collectionsChanged";
