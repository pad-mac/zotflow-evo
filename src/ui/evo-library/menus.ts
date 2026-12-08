/**
 * ZotFlow Evo (fork): the context menus of the library browser and the
 * collection tabs. See FORK.md.
 */
import { Menu } from "obsidian";

import {
    openAnnotationsTab,
    openBookSearch,
    openCollectionTab,
    openItem,
    openSourceNote,
    showInZotero,
} from "ui/evo-library/actions";

import {
    OPEN_EXTERNALLY_TITLE,
    canRevealFiles,
    openItemFileExternally,
    revealFileTitle,
    revealItemFile,
} from "ui/evo-library/reveal-file";
import {
    ANNOTATIONS_ICON,
    ANNOTATIONS_ICON_FALLBACK,
    iconOr,
} from "ui/evo-library/parts";

import { COLUMNS } from "utils/evo-library-model";
import { ZOTERO_NOTE_ICON } from "ui/icons";

import type { App, WorkspaceLeaf } from "obsidian";
import type { SortSpec } from "utils/evo-library-model";
import type { EvoItemRow } from "utils/evo-library-model";
import type { EvoScope } from "worker/services/evo-library";

/** Edits the item menu offers on the selection (the question comes at the row). */
export interface ItemMenuEdits {
    /** In a collection: take the selection out of it. */
    onRemove?: () => void;
    onTrash?: () => void;
    /** In the trash: bring the selection back. */
    onRestore?: () => void;
}

/** Right-click on a row. */
export function showItemMenu(
    app: App,
    leaf: WorkspaceLeaf,
    row: EvoItemRow,
    event: MouseEvent,
    edits: ItemMenuEdits = {},
): void {
    const menu = new Menu();
    const regular = row.itemType !== "attachment" && row.itemType !== "note";
    if (row.itemType === "note") {
        menu.addItem((item) =>
            item
                .setTitle("Open in a tab")
                .setIcon(ZOTERO_NOTE_ICON)
                .onClick(() =>
                    openItem(app, row.libraryID, row.key, row.itemType),
                ),
        );
    }
    if (row.attachment || row.itemType === "attachment") {
        menu.addItem((item) =>
            item
                .setTitle("Open")
                .setIcon("book-open")
                .onClick(() => openItem(app, row.libraryID, row.key)),
        );
    }
    if ((row.attachment || row.itemType === "attachment") && canRevealFiles()) {
        menu.addItem((item) =>
            item
                .setTitle(OPEN_EXTERNALLY_TITLE)
                .setIcon("external-link")
                .onClick(
                    () => void openItemFileExternally(row.libraryID, row.key),
                ),
        );
        menu.addItem((item) =>
            item
                .setTitle(revealFileTitle())
                .setIcon("folder-open")
                .onClick(() => void revealItemFile(row.libraryID, row.key)),
        );
    }
    if (regular) {
        menu.addItem((item) =>
            item
                .setTitle("Open source note")
                .setIcon("file-badge")
                .onClick(() => openSourceNote(row.libraryID, row.key)),
        );
    }
    if (regular && !row.attachment) {
        menu.addItem((item) =>
            item
                .setTitle("Search for the file")
                .setIcon("search")
                .onClick(() => void openBookSearch(app, leaf, row)),
        );
    }
    menu.addItem((item) =>
        item
            .setTitle("Show in Zotero")
            .setIcon("external-link")
            .onClick(() => showInZotero(row.libraryID, row.key)),
    );
    if (edits.onRemove || edits.onTrash || edits.onRestore) menu.addSeparator();
    if (edits.onRestore) {
        const onRestore = edits.onRestore;
        menu.addItem((item) =>
            item
                .setTitle("Restore to library")
                .setIcon("archive-restore")
                .onClick(onRestore),
        );
    }
    if (edits.onRemove) {
        const onRemove = edits.onRemove;
        menu.addItem((item) =>
            item
                .setTitle("Remove from collection…")
                .setIcon("folder-minus")
                .onClick(onRemove),
        );
    }
    if (edits.onTrash) {
        const onTrash = edits.onTrash;
        menu.addItem((item) =>
            item
                .setTitle("Move to trash…")
                .setIcon("trash-2")
                .setWarning(true)
                .onClick(onTrash),
        );
    }
    menu.showAtMouseEvent(event);
}

/** Right-click on a collection (or a library) in the browser's left pane. */
export function showCollectionMenu(
    app: App,
    scope: EvoScope,
    event: MouseEvent,
    options: {
        subcollections: boolean;
        onSubcollections: (on: boolean) => void;
        /** Whether it is pinned to the top; absent for a library. */
        pinned?: boolean;
        onPin?: (on: boolean) => void;
        onRename?: () => void;
        /** A new collection in this one (in the library: at its top). */
        onNewCollection?: () => void;
        onTrash?: () => void;
        /** A collection in the trash: bring it back. */
        onRestore?: () => void;
    },
): void {
    const menu = new Menu();
    if (options.onRestore) {
        const onRestore = options.onRestore;
        menu.addItem((item) =>
            item
                .setTitle("Restore to library")
                .setIcon("archive-restore")
                .onClick(onRestore),
        );
        menu.addSeparator();
    }
    if (options.onNewCollection) {
        const onNew = options.onNewCollection;
        menu.addItem((item) =>
            item
                .setTitle(
                    scope.collectionKey === null
                        ? "New collection…"
                        : "New sub-collection…",
                )
                .setIcon("folder-plus")
                .onClick(onNew),
        );
    }
    if (options.onRename) {
        const onRename = options.onRename;
        menu.addItem((item) =>
            item.setTitle("Rename…").setIcon("pencil").onClick(onRename),
        );
    }
    if (scope.collectionKey !== null && options.onPin) {
        const { onPin, pinned } = options;
        menu.addItem((item) =>
            item
                .setTitle(pinned ? "Unpin" : "Pin to the top")
                .setIcon(pinned ? "pin-off" : "pin")
                .onClick(() => onPin(!pinned)),
        );
    }
    if (scope.collectionKey !== null) {
        menu.addItem((item) =>
            item
                .setTitle("Open in new tab")
                .setIcon("panel-right-open")
                .onClick(() => void openCollectionTab(app, scope)),
        );
    }
    menu.addItem((item) =>
        item
            .setTitle("Show annotations")
            .setIcon(iconOr(ANNOTATIONS_ICON, ANNOTATIONS_ICON_FALLBACK))
            .onClick(() => void openAnnotationsTab(app, scope)),
    );
    menu.addSeparator();
    menu.addItem((item) =>
        item
            .setTitle("Show items from sub-collections")
            .setChecked(options.subcollections)
            .onClick(() => options.onSubcollections(!options.subcollections)),
    );
    if (options.onTrash) {
        const onTrash = options.onTrash;
        menu.addSeparator();
        menu.addItem((item) =>
            item
                .setTitle("Move collection to trash")
                .setIcon("trash-2")
                .setWarning(true)
                .onClick(onTrash),
        );
    }
    menu.showAtMouseEvent(event);
}

/**
 * The table's sort order, from the toolbar: any column, shown or not (so a
 * table sorted by date added need not show that column), either way.
 */
export function showSortMenu(
    event: MouseEvent,
    sort: SortSpec,
    onSort: (sort: SortSpec) => void,
): void {
    const menu = new Menu();
    for (const def of COLUMNS) {
        menu.addItem((item) =>
            item
                .setTitle(def.label)
                .setChecked(sort.column === def.id)
                .onClick(() =>
                    onSort({
                        column: def.id,
                        descending: sort.descending,
                    }),
                ),
        );
    }
    menu.addSeparator();
    menu.addItem((item) =>
        item
            .setTitle("Ascending")
            .setChecked(!sort.descending)
            .onClick(() => onSort({ ...sort, descending: false })),
    );
    menu.addItem((item) =>
        item
            .setTitle("Descending")
            .setChecked(sort.descending)
            .onClick(() => onSort({ ...sort, descending: true })),
    );
    menu.showAtMouseEvent(event);
}
