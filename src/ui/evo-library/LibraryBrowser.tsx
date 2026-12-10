/**
 * ZotFlow Evo (fork): the library browser, laid out like Zotero's main
 * window — collections on the left, the items in a table in the middle, the
 * selected item on the right (which a button in the toolbar shows and
 * hides). See FORK.md.
 */
import React, {
    useCallback,
    useEffect,
    useImperativeHandle,
    useMemo,
    useRef,
    useState,
} from "react";

import { workerBridge } from "bridge";
import { services } from "services/services";
import {
    addItemsToCollection,
    moveItemsToCollection,
    openAnnotationsTab,
    openFulltextSearch,
    openBookSearch,
    openCollectionTab,
    openItem,
    restoreItems,
    setItemsDrag,
} from "ui/evo-library/actions";
import { CollectionPane } from "ui/evo-library/CollectionPane";
import {
    createCollection,
    moveCollection,
    renameCollection,
    restoreCollection,
    trashCollection,
} from "ui/evo-library/collection-edits";
import { dropFilesOn, useFileDrop } from "ui/evo-library/file-drop";
import { ItemDetails, useItemDetails } from "ui/evo-library/ItemDetails";
import { ItemTable } from "ui/evo-library/ItemTable";
import {
    showCollectionMenu,
    showItemMenu,
    showSortMenu,
} from "ui/evo-library/menus";
import {
    ANNOTATIONS_ICON,
    ANNOTATIONS_ICON_FALLBACK,
    FilterInput,
    Icon,
    useLibraryChanges,
} from "ui/evo-library/parts";
import {
    publishScope,
    publishSelection,
    selectionLabel,
} from "ui/evo-library/selection";
import {
    useRowEditing,
    useScopeRows,
    useSelection,
    useTableSettings,
} from "ui/evo-library/useItems";
import {
    PINNED_SIBLINGS,
    RECENT_SORT,
    collectionId,
    keepOpenRows,
    viewColumns,
} from "utils/evo-library-model";

import type { App, WorkspaceLeaf } from "obsidian";
import type { CollectionTarget } from "ui/evo-library/CollectionPane";
import type { EvoItemRow } from "utils/evo-library-model";
import type {
    EvoCollectionNode,
    EvoLibraryNode,
    EvoScope,
} from "worker/services/evo-library";

export type BrowserTarget = CollectionTarget;

/** What the view asks of the browser (commands). */
export interface BrowserControl {
    /** Show a library or collection; null: the first library (My Library). */
    goTo(target: BrowserTarget | null): void;
    /** Put the cursor in the filter field. */
    focusFilter(): void;
    /**
     * Show a collection (or the library, its trash, a Recently Read) with an
     * item selected in it; the collections above it are opened.
     */
    reveal(target: BrowserTarget, itemKey: string): void;
}

function findName(
    libraries: EvoLibraryNode[],
    target: BrowserTarget | null,
): string {
    if (!target) return "";
    if (target.recent === "all") return "Recently Read";
    const lib = libraries.find((l) => l.libraryID === target.libraryID);
    if (!lib) return "";
    if (target.trash) return `Trash — ${lib.name}`;
    if (target.recent) return `Recently Read — ${lib.name}`;
    if (target.collectionKey === null) return lib.name;
    const walk = (nodes: EvoCollectionNode[]): string | null => {
        for (const n of nodes) {
            if (n.key === target.collectionKey) return n.name;
            const inner = walk(n.children);
            if (inner) return inner;
        }
        return null;
    };
    return walk(lib.collections) ?? walk(lib.trashedCollections ?? []) ?? "";
}

/** Which Recently Read lists are shown (settings). */
function readRecentSettings() {
    return {
        library: !!services.settings.evoRecentlyRead,
        all: !!services.settings.evoRecentlyReadAll,
    };
}

/** A list from data.json, with what does not belong in it left out. */
function storedList<T extends "string" | "number">(
    value: unknown,
    type: T,
): (T extends "string" ? string : number)[] {
    return Array.isArray(value)
        ? (value.filter((v) => typeof v === type) as (T extends "string"
              ? string
              : number)[])
        : [];
}

function saveSettings() {
    void services.saveSettings().catch((e: unknown) => {
        services.logService.error(
            "Failed to save the library browser settings",
            "EvoLibrary",
            e,
        );
    });
}

/** Drag a pane's edge: `onWidth` gets the new width, `onDone` it once more at the end. */
function startPaneResize(
    event: React.PointerEvent,
    start: number,
    sign: 1 | -1,
    onWidth: (width: number) => void,
    onDone: (width: number) => void,
) {
    if (event.button !== 0) return;
    event.preventDefault();
    const doc = (event.currentTarget as HTMLElement).ownerDocument;
    const startX = event.clientX;
    let width = start;
    const move = (ev: PointerEvent) => {
        width = Math.max(
            140,
            Math.min(900, Math.round(start + sign * (ev.clientX - startX))),
        );
        onWidth(width);
    };
    const up = () => {
        doc.removeEventListener("pointermove", move, true);
        doc.removeEventListener("pointerup", up, true);
        doc.removeEventListener("pointercancel", up, true);
        onDone(width);
    };
    doc.addEventListener("pointermove", move, true);
    doc.addEventListener("pointerup", up, true);
    doc.addEventListener("pointercancel", up, true);
}

export interface LibraryBrowserProps {
    app: App;
    leaf: WorkspaceLeaf;
    initial: BrowserTarget | null;
    onTarget: (target: BrowserTarget) => void;
    control?: React.Ref<BrowserControl>;
}

export function LibraryBrowser({
    app,
    leaf,
    initial,
    onTarget,
    control,
}: LibraryBrowserProps) {
    const [libraries, setLibraries] = useState<EvoLibraryNode[]>([]);
    const [target, setTarget] = useState<BrowserTarget | null>(initial);
    const [subcollections, setSubcollections] = useState(
        services.settings.evoLibrarySubcollections,
    );
    const [filter, setFilter] = useState("");
    const [panes, setPanes] = useState(() => ({
        ...services.settings.evoLibraryPanes,
    }));
    const [detailsShown, setDetailsShown] = useState(
        services.settings.evoLibraryDetailsShown !== false,
    );
    const [pinned, setPinned] = useState<string[]>(() => [
        ...(services.settings.evoPinnedCollections ?? []),
    ]);
    const [orders, setOrders] = useState<Record<string, string[]>>(() => ({
        ...(services.settings.evoCollectionOrder ?? {}),
    }));
    const [recentlyRead, setRecentlyRead] = useState(readRecentSettings);
    useEffect(
        () =>
            services.eventHub.settingsSaved.subscribe(() =>
                setRecentlyRead((current) => {
                    const next = readRecentSettings();
                    return next.library === current.library &&
                        next.all === current.all
                        ? current
                        : next;
                }),
            ),
        [],
    );
    const [renaming, setRenaming] = useState<string | null>(null);
    const [creating, setCreating] = useState<{
        libraryID: number;
        parentKey: string | null;
    } | null>(null);
    const filterRef = useRef<HTMLInputElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    /** An item to select once its collection's rows are in (reveal()). */
    const pendingSelect = useRef<string | null>(null);

    const loadLibraries = useCallback(() => {
        workerBridge.evoLibrary
            .getCollectionTree()
            .then((list) => {
                setLibraries(list);
                // Start in the first library, or after it went away.
                setTarget((current) => {
                    if (
                        current &&
                        (current.recent === "all" ||
                            list.some((l) => l.libraryID === current.libraryID))
                    )
                        return current;
                    return list[0]
                        ? { libraryID: list[0].libraryID, collectionKey: null }
                        : null;
                });
            })
            .catch((e: unknown) =>
                services.logService.error(
                    "Failed to read the collections",
                    "EvoLibrary",
                    e,
                ),
            );
    }, []);
    useEffect(loadLibraries, [loadLibraries]);
    useLibraryChanges(loadLibraries);

    useEffect(() => {
        if (target) onTarget(target);
    }, [target, onTarget]);

    useImperativeHandle(
        control,
        () => ({
            goTo(next) {
                const first = libraries[0];
                const to =
                    next ??
                    (first
                        ? { libraryID: first.libraryID, collectionKey: null }
                        : null);
                if (to) setTarget(to);
            },
            focusFilter() {
                const input = filterRef.current;
                if (!input) return;
                input.focus();
                input.select();
            },
            reveal(target, itemKey) {
                revealRef.current(target, itemKey);
            },
        }),
        [libraries],
    );
    const revealRef = useRef<(target: BrowserTarget, itemKey: string) => void>(
        () => {},
    );
    /** The collection reveal() showed last: the pane opens what is above it. */
    const [revealed, setRevealed] = useState<{
        libraryID: number;
        collectionKey: string;
    } | null>(null);

    const scope = useMemo<EvoScope | null>(
        () =>
            target
                ? {
                      libraryID: target.libraryID,
                      collectionKey:
                          target.trash || target.recent
                              ? null
                              : target.collectionKey,
                      subcollections,
                      trash: !!target.trash,
                      ...(target.recent ? { recent: target.recent } : {}),
                  }
                : null,
        [target, subcollections],
    );
    const { rows, loading } = useScopeRows(scope);
    // A Recently Read list goes back to its library when its setting is turned off.
    useEffect(() => {
        if (!target?.recent) return;
        const on =
            target.recent === "all" ? recentlyRead.all : recentlyRead.library;
        if (on) return;
        const first = libraries[0];
        setTarget(
            target.recent === "library"
                ? { libraryID: target.libraryID, collectionKey: null }
                : first
                  ? { libraryID: first.libraryID, collectionKey: null }
                  : null,
        );
    }, [target, recentlyRead, libraries]);
    const fileDrop = useFileDrop(
        scope && !scope.trash && !scope.recent
            ? { libraryID: scope.libraryID, collectionKey: scope.collectionKey }
            : null,
    );
    const table = useTableSettings("library");
    const recent = scope?.recent;
    const columns = useMemo(
        () => viewColumns(table.columns, recent),
        [table.columns, recent],
    );
    const sel = useSelection(rows, filter, recent ? RECENT_SORT : table.sort);
    const editing = useRowEditing(scope, sel, bodyRef);

    const focused = sel.shown.find((r) => r.key === sel.focusKey) ?? null;
    const details = useItemDetails(detailsShown ? focused : null);

    revealRef.current = (to, itemKey) => {
        pendingSelect.current = itemKey;
        setFilter("");
        setTarget(to);
        if (to.collectionKey !== null && !to.trash && !to.recent)
            setRevealed({
                libraryID: to.libraryID,
                collectionKey: to.collectionKey,
            });
    };
    // Select the item reveal() asked for once its collection is listed.
    const selectKey = sel.selectKey;
    useEffect(() => {
        const key = pendingSelect.current;
        if (!key || loading) return;
        if (selectKey(key)) {
            pendingSelect.current = null;
            bodyRef.current?.focus();
        }
    }, [rows, loading, selectKey]);

    // The item details tab and "save to the selected item" follow this.
    useEffect(() => {
        if (focused)
            publishSelection({
                libraryID: focused.libraryID,
                key: focused.key,
                label: selectionLabel(focused),
                itemType: focused.itemType,
            });
    }, [focused]);

    // The tree's open collections and folded libraries (beta.41).
    const saveFolds = useCallback(
        (open: string[], closedLibraries: number[]) => {
            services.settings.evoLibraryOpenCollections = keepOpenRows(
                open,
                libraries,
            );
            services.settings.evoLibraryClosedLibraries = closedLibraries;
            saveSettings();
        },
        [libraries],
    );

    const setSub = useCallback((on: boolean) => {
        setSubcollections(on);
        services.settings.evoLibrarySubcollections = on;
        saveSettings();
    }, []);

    const toggleDetails = useCallback(() => {
        setDetailsShown((on) => {
            services.settings.evoLibraryDetailsShown = !on;
            saveSettings();
            return !on;
        });
    }, []);

    const pin = useCallback((id: string, on: boolean) => {
        setPinned((current) => {
            const next = on
                ? current.includes(id)
                    ? current
                    : [...current, id]
                : current.filter((p) => p !== id);
            services.settings.evoPinnedCollections = next;
            saveSettings();
            return next;
        });
    }, []);

    const reorder = useCallback((siblings: string, order: string[]) => {
        if (siblings === PINNED_SIBLINGS) {
            setPinned((current) => {
                // Pins not shown (their library is gone, say) keep their place at the end.
                const next = [
                    ...order,
                    ...current.filter((p) => !order.includes(p)),
                ];
                services.settings.evoPinnedCollections = next;
                saveSettings();
                return next;
            });
            return;
        }
        setOrders((current) => {
            const next = { ...current, [siblings]: order };
            services.settings.evoCollectionOrder = next;
            saveSettings();
            return next;
        });
    }, []);

    const rootRef = useRef<HTMLDivElement>(null);
    const resize = (
        which: "collections" | "details",
        event: React.PointerEvent,
    ) =>
        startPaneResize(
            event,
            panes[which],
            which === "collections" ? 1 : -1,
            (width) =>
                rootRef.current?.style.setProperty(
                    `--zotflow-evo-pane-${which}`,
                    width + "px",
                ),
            (width) => {
                setPanes((current) => {
                    const next = { ...current, [which]: width };
                    services.settings.evoLibraryPanes = next;
                    saveSettings();
                    return next;
                });
            },
        );

    const dragRows = (row: EvoItemRow, event: React.DragEvent) => {
        const items =
            sel.selected.has(row.key) && sel.selectedRows.length > 1
                ? sel.selectedRows
                : [row];
        const from =
            scope && !scope.trash && !scope.recent ? scope.collectionKey : null;
        if (!setItemsDrag(event.dataTransfer, items, from))
            event.preventDefault();
    };

    const name = findName(libraries, target);
    useEffect(() => {
        // The trash is no place to save new items to, nor Recently Read.
        if (target && name && !target.trash && !target.recent)
            publishScope({
                libraryID: target.libraryID,
                collectionKey: target.collectionKey,
                label: name,
            });
    }, [target, name]);
    const inTrash = !!scope?.trash;
    /** The trash and Recently Read: no annotations or full text of "here". */
    const special = inTrash || !!recent;

    return (
        <div
            ref={rootRef}
            className={
                "zotflow-evo-browser" +
                (detailsShown ? "" : " is-details-hidden")
            }
            style={
                {
                    "--zotflow-evo-pane-collections": panes.collections + "px",
                    "--zotflow-evo-pane-details": panes.details + "px",
                } as React.CSSProperties
            }
        >
            <div className="zotflow-evo-pane is-collections">
                <CollectionPane
                    libraries={libraries}
                    reveal={revealed}
                    initialOpen={storedList(
                        services.settings.evoLibraryOpenCollections,
                        "string",
                    )}
                    initialClosedLibraries={storedList(
                        services.settings.evoLibraryClosedLibraries,
                        "number",
                    )}
                    onFolds={saveFolds}
                    scope={scope}
                    pinned={pinned}
                    orders={orders}
                    onSelect={(t) => setTarget(t)}
                    onOpenTab={(t) =>
                        void openCollectionTab(app, { ...t, subcollections })
                    }
                    onMenu={(t, e) => {
                        const id =
                            t.collectionKey === null
                                ? null
                                : collectionId(t.libraryID, t.collectionKey);
                        const key = t.collectionKey;
                        showCollectionMenu(
                            app,
                            {
                                libraryID: t.libraryID,
                                collectionKey: t.collectionKey,
                                subcollections,
                            },
                            e.nativeEvent,
                            t.trashed && key
                                ? {
                                      subcollections,
                                      onSubcollections: setSub,
                                      onRestore: () =>
                                          void restoreCollection(
                                              t.libraryID,
                                              key,
                                          ),
                                  }
                                : {
                                      subcollections,
                                      onSubcollections: setSub,
                                      pinned: id
                                          ? pinned.includes(id)
                                          : undefined,
                                      onPin: id
                                          ? (on) => pin(id, on)
                                          : undefined,
                                      onRename: id
                                          ? () => setRenaming(id)
                                          : undefined,
                                      onNewCollection: () =>
                                          setCreating({
                                              libraryID: t.libraryID,
                                              parentKey: key,
                                          }),
                                      onTrash: key
                                          ? () =>
                                                void trashCollection(
                                                    t.libraryID,
                                                    key,
                                                ).then((ok) => {
                                                    // Its items are still listed;
                                                    // the library is shown instead.
                                                    if (
                                                        ok &&
                                                        target?.collectionKey ===
                                                            key
                                                    )
                                                        setTarget({
                                                            libraryID:
                                                                t.libraryID,
                                                            collectionKey: null,
                                                        });
                                                })
                                          : undefined,
                                  },
                        );
                    }}
                    onReorder={reorder}
                    renaming={renaming}
                    onRenamed={(node, newName) => {
                        setRenaming(null);
                        const trimmed = newName?.trim();
                        if (trimmed && trimmed !== node.name)
                            void renameCollection(
                                node.libraryID,
                                node.key,
                                trimmed,
                            );
                    }}
                    onMove={(node, parentKey, placed) =>
                        void moveCollection(
                            node.libraryID,
                            node.key,
                            parentKey,
                        ).then((ok) => {
                            if (ok && placed)
                                reorder(placed.siblings, placed.order);
                        })
                    }
                    indent={services.settings.evoCollectionIndent !== false}
                    recentlyRead={recentlyRead}
                    onDropFiles={dropFilesOn}
                    onDropItems={(items, collection, move) =>
                        void (move && items.fromCollection
                            ? moveItemsToCollection(
                                  items.libraryID,
                                  items.keys,
                                  items.fromCollection,
                                  collection.key,
                                  collection.name,
                              )
                            : addItemsToCollection(
                                  items.libraryID,
                                  items.keys,
                                  collection.key,
                                  collection.name,
                              ))
                    }
                    creating={creating}
                    onCreated={(newName) => {
                        const at = creating;
                        setCreating(null);
                        if (!at || !newName) return;
                        void createCollection(
                            at.libraryID,
                            newName,
                            at.parentKey,
                        ).then((key) => {
                            if (key)
                                setTarget({
                                    libraryID: at.libraryID,
                                    collectionKey: key,
                                });
                        });
                    }}
                />
            </div>
            <div
                className="zotflow-evo-split"
                onPointerDown={(e) => resize("collections", e)}
            />
            <div
                className={
                    "zotflow-evo-pane is-items" +
                    (fileDrop.over ? " is-file-drop" : "")
                }
                {...fileDrop.handlers}
            >
                <div className="zotflow-evo-toolbar">
                    <span className="zotflow-evo-toolbar-title" title={name}>
                        {name}
                    </span>
                    <span className="zotflow-evo-toolbar-count">
                        {loading ? "…" : sel.shown.length}
                    </span>
                    <FilterInput
                        ref={filterRef}
                        placeholder="Filter"
                        value={filter}
                        onChange={setFilter}
                        onKeyDown={(e) => {
                            if (e.key === "ArrowDown" || e.key === "Enter") {
                                e.preventDefault();
                                bodyRef.current?.focus();
                                if (!sel.focusKey) sel.move(1, false);
                            } else if (e.key === "Escape" && filter) {
                                e.preventDefault();
                                setFilter("");
                            }
                        }}
                    />
                    {!recent && (
                        <span
                            className="zotflow-evo-tool"
                            title="Sort by"
                            onClick={(e) =>
                                showSortMenu(
                                    e.nativeEvent,
                                    table.sort,
                                    table.setSort,
                                )
                            }
                        >
                            <Icon name="arrow-up-down" fallback="arrow-down" />
                        </span>
                    )}
                    {!recent && (
                        <span
                            className={
                                "zotflow-evo-tool" +
                                (subcollections ? " is-on" : "")
                            }
                            title="Show items from sub-collections"
                            aria-pressed={subcollections}
                            onClick={() => setSub(!subcollections)}
                        >
                            <Icon name="folder-tree" />
                        </span>
                    )}
                    {!special && (
                        <span
                            className="zotflow-evo-tool"
                            title="Show the annotations of this collection"
                            onClick={() =>
                                scope && void openAnnotationsTab(app, scope)
                            }
                        >
                            <Icon
                                name={ANNOTATIONS_ICON}
                                fallback={ANNOTATIONS_ICON_FALLBACK}
                            />
                        </span>
                    )}
                    {!special && (
                        <span
                            className="zotflow-evo-tool"
                            title="Search the full text of the documents here"
                            onClick={() =>
                                scope &&
                                void openFulltextSearch(app, [
                                    {
                                        libraryID: scope.libraryID,
                                        collectionKey: scope.collectionKey,
                                    },
                                ], leaf)
                            }
                        >
                            <Icon name="text-search" fallback="search" />
                        </span>
                    )}
                    <span
                        className={
                            "zotflow-evo-tool" + (detailsShown ? " is-on" : "")
                        }
                        title={
                            detailsShown
                                ? "Hide the item pane"
                                : "Show the item pane"
                        }
                        aria-pressed={detailsShown}
                        onClick={toggleDetails}
                    >
                        <Icon name="panel-right" />
                    </span>
                </div>
                <ItemTable
                    rows={sel.shown}
                    columns={columns}
                    widths={table.widths}
                    sort={recent ? RECENT_SORT : table.sort}
                    selected={sel.selected}
                    focusKey={sel.focusKey}
                    prompt={editing.prompt}
                    bodyRef={bodyRef}
                    emptyText={
                        loading
                            ? "Loading…"
                            : filter
                              ? "Nothing matches the filter."
                              : inTrash
                                ? "The trash is empty."
                                : recent
                                  ? "Nothing read yet."
                                  : "No items."
                    }
                    onSort={recent ? () => {} : table.toggleSort}
                    onColumns={(next) =>
                        table.setColumns(
                            // The columns a Recently Read list adds are not
                            // kept for the other views unless they were there.
                            next.filter(
                                (c) =>
                                    table.columns.includes(c) ||
                                    !columns.includes(c),
                            ),
                        )
                    }
                    onWidths={table.setWidths}
                    onSelect={sel.select}
                    onSelectAll={sel.selectAll}
                    onMove={sel.move}
                    onOpen={(row) =>
                        openItem(
                            app,
                            row.libraryID,
                            row.key,
                            row.itemType,
                            row.attachment,
                        )
                    }
                    onMenu={(row, e) => {
                        if (!sel.selected.has(row.key))
                            sel.select(row, {
                                ctrlKey: false,
                                metaKey: false,
                                shiftKey: false,
                            });
                        showItemMenu(
                            app,
                            leaf,
                            row,
                            e.nativeEvent,
                            inTrash
                                ? {
                                      onRestore: () =>
                                          void restoreItems(
                                              row.libraryID,
                                              sel.selected.has(row.key)
                                                  ? sel.selectedRows.map(
                                                        (r) => r.key,
                                                    )
                                                  : [row.key],
                                          ),
                                  }
                                : {
                                      onRemove:
                                          scope?.collectionKey != null
                                              ? () => editing.ask(false)
                                              : undefined,
                                      onTrash: () => editing.ask(true),
                                  },
                        );
                    }}
                    onDragRows={dragRows}
                    onSearch={(row) => void openBookSearch(app, leaf, row)}
                    onDeleteKey={inTrash ? () => {} : editing.ask}
                    onPromptConfirm={editing.confirm}
                    onPromptCancel={editing.cancel}
                />
            </div>
            {detailsShown && (
                <>
                    <div
                        className="zotflow-evo-split"
                        onPointerDown={(e) => resize("details", e)}
                    />
                    <div className="zotflow-evo-pane is-details">
                        <ItemDetails
                            app={app}
                            leaf={leaf}
                            details={details}
                            onShowInCollection={(
                                libraryID,
                                collectionKey,
                                itemKey,
                            ) =>
                                revealRef.current(
                                    { libraryID, collectionKey },
                                    itemKey,
                                )
                            }
                            count={sel.selected.size}
                        />
                    </div>
                </>
            )}
        </div>
    );
}
