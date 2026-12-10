/**
 * ZotFlow Evo (fork, beta.42): what the sidebar's library tree does with
 * what is in it. An item (a card): a double click opens it as the library
 * browser does (its PDF, else EPUB, else snapshot; a note in a tab), a drag
 * drops its citation (a standalone file: its link, an image its embed); its right-click menu opens its source note, shows it
 * in the library browser, extracts its annotation images, makes a child
 * note. A collection or library: its menu opens it in a tab, shows its
 * annotations, makes the source notes of (or extracts the images of) every
 * item in it. See FORK.md.
 */
import { Menu, setIcon } from "obsidian";

import { workerBridge } from "bridge";
import { services } from "services/services";
import { getItemTypeIcon } from "ui/icons";
import { openItem, revealInLibrary } from "ui/evo-library/actions";
import { addCollectionMenuItems } from "ui/evo-library/tree-hooks";
import {
    ZOTFLOW_CITATION_MIME,
    type ZotFlowCitationPayload,
} from "ui/editor/citation-helper";
import { openItemNote, openItemNoteInEditor } from "utils/viewer";
import { plainTitle } from "utils/evo-library-model";
import { dropLinkOf } from "utils/evo-zotero-links";
import { revealTarget } from "utils/evo-sidebar-model";

import type { App } from "obsidian";
import type { EvoItemRow } from "utils/evo-library-model";

import type { CardLine, FolderLine } from "utils/evo-sidebar-model";

function failed(what: string, notice: string, err: unknown) {
    services.logService.error(what, "TreeView", err);
    services.notificationService.notify("error", notice);
}

/** A double click (or Enter) on a card: as in the library browser's table. */
export function openCard(app: App, row: EvoItemRow): void {
    openItem(app, row.libraryID, row.key, row.itemType, row.attachment);
}

function openSourceNote(row: EvoItemRow) {
    void workerBridge.libraryNote
        .openNote(row.libraryID, row.key, {
            forceUpdateContent: true,
            forceUpdateImages: false,
        })
        .catch((err: unknown) =>
            failed(
                "Failed to create/open note",
                "Failed to open source note.",
                err,
            ),
        );
}

/** The right-click menu of a card. */
export function showCardMenu(
    app: App,
    line: CardLine,
    event: MouseEvent,
): void {
    const { row } = line;
    const menu = new Menu();
    const reveal = () => {
        const { collectionKey, where } = revealTarget(line);
        void revealInLibrary(
            app,
            row.libraryID,
            collectionKey,
            row.key,
            where,
        ).catch((err: unknown) =>
            failed(
                "Failed to show the item in the library",
                "Failed to open the library.",
                err,
            ),
        );
    };

    if (row.itemType !== "note") {
        menu.addItem((item) =>
            item
                .setTitle("Open source note")
                .setIcon("file-badge")
                .onClick(() => openSourceNote(row)),
        );
        menu.addItem((item) =>
            item
                .setTitle("Open in library")
                .setIcon("library-big")
                .onClick(reveal),
        );
        menu.addItem((item) =>
            item
                .setTitle("Extract annotation images")
                .setIcon("image")
                .onClick(async () => {
                    try {
                        // Open/update the note file (foreground)
                        await workerBridge.libraryNote.openNote(
                            row.libraryID,
                            row.key,
                            {
                                forceUpdateContent: true,
                                forceUpdateImages: false,
                            },
                        );
                        // Extract images as a background task
                        const taskId =
                            await workerBridge.createBatchExtractImagesTask({
                                items: [
                                    {
                                        libraryID: row.libraryID,
                                        itemKey: row.key,
                                    },
                                ],
                                forceUpdate: true,
                            });
                        services.notificationService.notify(
                            "success",
                            `Image extraction started (task ${taskId.slice(0, 8)})`,
                        );
                    } catch (err) {
                        failed(
                            "Failed to start image extraction",
                            "Failed to start image extraction.",
                            err,
                        );
                    }
                }),
        );
        // A standalone file has no child notes; nor where notes cannot be
        // edited (read-only, or the key lacks notes/write).
        if (
            row.itemType !== "attachment" &&
            services.libraryCache.canEditNotes(row.libraryID)
        ) {
            menu.addItem((item) =>
                item
                    .setTitle("Create child note")
                    .setIcon("sticky-note")
                    .onClick(async () => {
                        try {
                            const noteKey =
                                await workerBridge.itemNote.createChildNote(
                                    row.libraryID,
                                    row.key,
                                );
                            await workerBridge.libraryNote.triggerUpdate(
                                row.libraryID,
                                row.key,
                                {
                                    forceUpdateContent: true,
                                },
                            );
                            await openItemNote(
                                row.libraryID,
                                noteKey,
                                services.app,
                            );
                        } catch (err) {
                            failed(
                                "Failed to create child note",
                                "Failed to create child note.",
                                err,
                            );
                        }
                    }),
            );
        }
    } else {
        menu.addItem((item) =>
            item
                .setTitle("Open in Note Editor (Experimental)")
                .setIcon("pencil")
                .onClick(async () => {
                    try {
                        await openItemNoteInEditor(
                            row.libraryID,
                            row.key,
                            services.app,
                        );
                    } catch (err) {
                        failed(
                            "Failed to open note in Note Editor",
                            "Failed to open note in Note Editor.",
                            err,
                        );
                    }
                }),
        );
        menu.addItem((item) =>
            item
                .setTitle("Open in library")
                .setIcon("library-big")
                .onClick(reveal),
        );
        if (!line.place.startsWith("trash:"))
            menu.addItem((item) =>
                item
                    .setTitle("Delete note")
                    .setIcon("trash-2")
                    .onClick(async () => {
                        try {
                            await workerBridge.itemNote.deleteNote(
                                row.libraryID,
                                row.key,
                            );
                            services.eventHub.treeChanged.emit();
                            services.notificationService.notify(
                                "success",
                                "Note deleted.",
                            );
                        } catch (err) {
                            failed(
                                "Failed to delete note",
                                "Failed to delete note.",
                                err,
                            );
                        }
                    }),
            );
    }
    menu.showAtMouseEvent(event);
}

/** The items (not notes) of a collection with the ones inside it, or of a whole library. */
async function itemsIn(
    line: FolderLine,
): Promise<{ libraryID: number; itemKey: string }[]> {
    const rows = await workerBridge.evoLibrary.listItems(
        {
            libraryID: line.libraryID,
            collectionKey:
                line.kind === "collection" ? (line.key ?? null) : null,
            subcollections: true,
        },
        { counts: false },
    );
    return rows
        .filter((r) => r.itemType !== "note")
        .map((r) => ({ libraryID: r.libraryID, itemKey: r.key }));
}

/** The right-click menu of a collection or a library (none for the other rows). */
export function showFolderMenu(line: FolderLine, event: MouseEvent): void {
    if (line.kind === "place") return;
    const menu = new Menu();
    // ZotFlow Evo: open a collection in a tab, show its annotations.
    addCollectionMenuItems(menu, {
        data: {
            nodeType: line.kind,
            libraryID: line.libraryID,
            key: line.key ?? String(line.libraryID),
        },
    });
    menu.addItem((item) =>
        item
            .setTitle("Create source note for all child items")
            .setIcon("file-plus")
            .onClick(async () => {
                try {
                    const items = await itemsIn(line);
                    const taskId = await workerBridge.createBatchNoteTask(
                        { items },
                        {},
                        false,
                    );
                    services.notificationService.notify(
                        "success",
                        `Batch note creation started (task ${taskId.slice(0, 8)})`,
                    );
                } catch (err) {
                    failed(
                        "Failed to start batch note task",
                        "Failed to start batch note creation.",
                        err,
                    );
                }
            }),
    );
    menu.addItem((item) =>
        item
            .setTitle("Extract anno images for all child items")
            .setIcon("image")
            .onClick(async () => {
                try {
                    const items = await itemsIn(line);
                    const taskId =
                        await workerBridge.createBatchExtractImagesTask({
                            items,
                            forceUpdate: true,
                        });
                    services.notificationService.notify(
                        "success",
                        `Batch image extraction started (task ${taskId.slice(0, 8)})`,
                    );
                } catch (err) {
                    failed(
                        "Failed to start batch image extraction task",
                        "Failed to start batch image extraction.",
                        err,
                    );
                }
            }),
    );
    menu.showAtMouseEvent(event);
}

/**
 * A card dragged into a note: an item drops its citation (the drop handler
 * resolves the format), a standalone file a link that opens it. Notes are
 * not dragged.
 */
export function startCardDrag(event: DragEvent, row: EvoItemRow): void {
    const dt = event.dataTransfer;
    if (!dt) return;
    const title = plainTitle(row.title) || "Untitled";
    let plainText = title;
    let action = "Insert citation here";
    const citation = row.itemType !== "attachment";
    if (!citation) {
        // A standalone file as from the library: a PDF, EPUB or snapshot a
        // link that opens it, an image its embed, anything else its title.
        const link = dropLinkOf(
            row,
            services.libraryCache.isGroup(row.libraryID),
        );
        plainText = link ?? title;
        action = !link
            ? "Insert title here"
            : row.attachment === "image"
              ? "Insert image here"
              : "Insert link here";
    } else {
        const payload: ZotFlowCitationPayload = {
            type: "zotflow-citation",
            libraryID: row.libraryID,
            key: row.key,
        };
        dt.setData(ZOTFLOW_CITATION_MIME, JSON.stringify(payload));
    }

    // The drag's image, with Obsidian's classes.
    const doc = (event.target as Node | null)?.ownerDocument ?? document;
    const ghost = doc.win.createDiv({ cls: "drag-ghost" });
    const self = ghost.createDiv({ cls: "drag-ghost-self" });
    setIcon(self, getItemTypeIcon(row.itemType) || "file");
    self.createSpan({ text: title });
    ghost.createDiv({ cls: "drag-ghost-action", text: action });
    doc.body.appendChild(ghost);
    (event.target as HTMLElement | null)?.addEventListener(
        "dragend",
        () => ghost.remove(),
        { once: true },
    );

    // text/plain serves as fallback for non-ZotFlow drop targets
    dt.setData("text/plain", plainText);
    dt.setDragImage(ghost, 0, 0);
    dt.effectAllowed = "copy";
}
