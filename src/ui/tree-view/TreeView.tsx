/**
 * The sidebar's library tree. ZotFlow Evo (beta.42): drawn like the library
 * browser's left pane, from its data and in its order — pinned collections
 * first, My Library before the groups, collections as dragged there,
 * libraries in bold, no icons but the trash's — with the items of an open
 * collection as cards (title; creator, year, type). The search looks
 * through every library and lists its results under the libraries that
 * have any, each card with the collections it is in. Lines are worked out
 * in `utils/evo-sidebar-model.ts`; what a card or a row does in
 * `sidebar-actions.ts`. See FORK.md.
 */
import React, {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { Menu } from "obsidian";

import { workerBridge } from "bridge";
import { services } from "services/services";
import { subscribeSyncHealth } from "services/evo-sync-health";
import { ObsidianIcon } from "../ObsidianIcon";
import { TreeSearchSuggest } from "./search-suggest";
import { SidebarLineView } from "./SidebarLine";
import { openCard, showCardMenu, showFolderMenu } from "./sidebar-actions";
import { openCollectionFromTree } from "ui/evo-library/tree-hooks";
import { keepOpenRows } from "utils/evo-library-model";
import {
    itemSortSpec,
    lineOffsets,
    placeScope,
    placesToRefresh,
    searchLines,
    treeLines,
    windowOf,
} from "utils/evo-sidebar-model";
import { fireAndForgetIn } from "utils/fire-and-forget";

import type { ItemSortOrder } from "settings/types";
import type { SyncHealth } from "services/evo-sync-health";
import type { EvoItemRow } from "utils/evo-library-model";
import type { FolderLine, SidebarLine } from "utils/evo-sidebar-model";
import type { EvoLibraryNode } from "worker/services/evo-library";

const ff = fireAndForgetIn("TreeView");

/** The space above the first line (`.zotflow-evo-sb`'s padding-top). */
const LIST_PADDING = 6;

const ITEM_SORT_OPTIONS: { label: string; value: ItemSortOrder }[] = [
    { label: "Title (A to Z)", value: "title-asc" },
    { label: "Title (Z to A)", value: "title-desc" },
    { label: "Modified time (new to old)", value: "modified-new" },
    { label: "Modified time (old to new)", value: "modified-old" },
    { label: "Created time (new to old)", value: "added-new" },
    { label: "Created time (old to new)", value: "added-old" },
];

/** A list kept in data.json, with what does not belong in it left out. */
function storedStrings(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : [];
}

/** What the tree takes from the library browser's settings. */
function readLibrarySettings() {
    const s = services.settings;
    return {
        pinned: storedStrings(s.evoPinnedCollections),
        orders: s.evoCollectionOrder ?? {},
        indent: s.evoCollectionIndent !== false,
        recentlyRead: {
            library: !!s.evoRecentlyRead,
            all: !!s.evoRecentlyReadAll,
        },
    };
}

function isFolder(line: SidebarLine | undefined): line is FolderLine {
    return (
        !!line &&
        (line.kind === "library" ||
            line.kind === "collection" ||
            line.kind === "place")
    );
}

/** Lines that can be selected (with the arrow keys, too). */
function selectable(line: SidebarLine | undefined): boolean {
    return !!line && (line.kind === "card" || isFolder(line));
}

/** Root React component for the Zotero library tree in the sidebar. */
export const ZotFlowTree = () => {
    const [libraries, setLibraries] = useState<EvoLibraryNode[] | null>(null);
    const [counts, setCounts] = useState<Record<string, number>>({});
    const [items, setItems] = useState<ReadonlyMap<string, EvoItemRow[]>>(
        () => new Map(),
    );
    const [open, setOpen] = useState<ReadonlySet<string>>(
        () => new Set(storedStrings(services.settings.evoSidebarOpen)),
    );
    const [lib, setLib] = useState(readLibrarySettings);
    const [itemSort, setItemSort] = useState<ItemSortOrder>(
        () => services.settings.treeItemSort,
    );
    const [term, setTerm] = useState("");
    const [search, setSearch] = useState<{
        term: string;
        rows: EvoItemRow[];
        tokens: string[];
    } | null>(null);
    const [searchFolded, setSearchFolded] = useState<ReadonlySet<number>>(
        () => new Set(),
    );
    const [selected, setSelected] = useState<string | null>(null);
    const [syncHealth, setSyncHealth] = useState<SyncHealth>(() => new Map());
    const [view, setView] = useState({ top: 0, height: 600 });
    const scrollRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    /** Places asked for and not answered yet (so each is asked once). */
    const asked = useRef(new Set<string>());
    /** Bumped on a reload: answers to an older one are dropped. */
    const generation = useRef(0);

    useEffect(() => subscribeSyncHealth(setSyncHealth), []);
    useEffect(
        () =>
            services.eventHub.settingsSaved.subscribe(() =>
                setLib(readLibrarySettings()),
            ),
        [],
    );

    // Attach operator/value autocomplete to the search input (once).
    useEffect(() => {
        if (!searchInputRef.current) return;
        new TreeSearchSuggest(services.app, searchInputRef.current, (value) =>
            setTerm(value),
        );
    }, []);

    const loadTree = useCallback(async () => {
        const [list, numbers] = await Promise.all([
            workerBridge.evoLibrary.getCollectionTree(),
            workerBridge.evoLibrary.sidebarCounts(),
        ]);
        setLibraries(list);
        setCounts(numbers);
    }, []);

    const loadPlace = useCallback((id: string, gen: number) => {
        const scope = placeScope(id);
        if (!scope) return;
        asked.current.add(id);
        workerBridge.evoLibrary
            .listItems(scope, { counts: false })
            .then((rows) => {
                if (gen !== generation.current) return;
                setItems((current) => new Map(current).set(id, rows));
            })
            .catch((err: unknown) =>
                services.logService.error(
                    "Failed to list the items",
                    "TreeView",
                    err,
                ),
            )
            .finally(() => {
                if (gen === generation.current) asked.current.delete(id);
            });
    }, []);

    useEffect(() => {
        loadTree().catch((err: unknown) =>
            services.logService.error("Failed to load tree", "TreeView", err),
        );
    }, [loadTree]);

    const itemsRef = useRef(items);
    itemsRef.current = items;
    const openRef = useRef(open);
    openRef.current = open;

    // The library changed: the collections, the counts, the open lists
    // (kept on screen until their new rows come; closed ones are dropped,
    // to be read again when opened) and the search again.
    const reload = useCallback(() => {
        const gen = ++generation.current;
        asked.current.clear();
        void workerBridge.treeView.refreshTree();
        loadTree().catch((err: unknown) =>
            services.logService.error(
                "Failed to refresh tree",
                "TreeView",
                err,
            ),
        );
        const kept = new Map<string, EvoItemRow[]>();
        for (const [id, rows] of itemsRef.current) {
            if (!openRef.current.has(id)) continue;
            kept.set(id, rows);
            loadPlace(id, gen);
        }
        setItems(kept);
        setSearch((current) => (current ? { ...current, term: "" } : current));
    }, [loadTree, loadPlace]);
    // What changed decides what is read again, at most every 400 ms: a sync,
    // the collections or the tree's shape, all of it; an item's fields (a
    // note's text, typed in a source note, comes every 2 s) only the open
    // lists showing it, and the search's index is rebuilt at the next
    // search; a read, the Recently Read lists. Annotations are not shown.
    useEffect(() => {
        const hub = services.eventHub;
        let full = false;
        let read = false;
        const changed = new Set<string>();
        let timer: number | null = null;
        const flush = () => {
            timer = null;
            if (full) {
                reload();
            } else {
                if (changed.size) void workerBridge.treeView.refreshTree();
                const gen = generation.current;
                for (const id of placesToRefresh(
                    itemsRef.current,
                    openRef.current,
                    changed,
                    read,
                ))
                    loadPlace(id, gen);
            }
            full = false;
            read = false;
            changed.clear();
        };
        const schedule = () => {
            if (timer !== null) window.clearTimeout(timer);
            timer = window.setTimeout(flush, 400);
        };
        const all = () => {
            full = true;
            schedule();
        };
        const offs = [
            hub.treeChanged.subscribe((change) => {
                if (!change) full = true;
                else
                    for (const key of change.keys)
                        changed.add(`${change.libraryID}:${key}`);
                schedule();
            }),
            hub.syncFinished.subscribe(all),
            hub.collectionsChanged.subscribe(all),
            hub.itemRead.subscribe(() => {
                read = true;
                schedule();
            }),
        ];
        return () => {
            if (timer !== null) window.clearTimeout(timer);
            for (const off of offs) off();
        };
    }, [reload, loadPlace]);

    // Debounced worker-side search across every library.
    useEffect(() => {
        const trimmed = term.trim();
        if (!trimmed) {
            setSearch(null);
            return;
        }
        if (search?.term === trimmed) return;
        let cancelled = false;
        const handle = window.setTimeout(() => {
            workerBridge.treeView
                .searchTree(trimmed)
                .then((res) => {
                    if (cancelled) return;
                    setSearch({
                        term: trimmed,
                        rows: res.rows,
                        tokens: res.freeTokens,
                    });
                })
                .catch((err: unknown) =>
                    services.logService.error(
                        "Tree search failed",
                        "TreeView",
                        err,
                    ),
                );
        }, 150);
        return () => {
            cancelled = true;
            window.clearTimeout(handle);
        };
    }, [term, search?.term]);

    // A new search starts with every library unfolded.
    useEffect(() => setSearchFolded(new Set()), [search?.term]);

    const sort = useMemo(() => itemSortSpec(itemSort), [itemSort]);
    const lines = useMemo<SidebarLine[]>(() => {
        if (!libraries) return [];
        if (term.trim() && search) {
            return searchLines(
                libraries,
                search.rows,
                searchFolded,
                lib.orders,
            );
        }
        return treeLines({
            libraries,
            pinned: lib.pinned,
            orders: lib.orders,
            open,
            counts,
            items,
            sort,
            recentlyRead: lib.recentlyRead,
            indent: lib.indent,
        });
    }, [libraries, term, search, searchFolded, lib, open, counts, items, sort]);

    // Read the lists the open places show and have not got yet.
    useEffect(() => {
        if (search) return;
        for (const line of lines) {
            if (line.kind !== "note" || !line.id.endsWith("/loading")) continue;
            const place = line.parent;
            if (place && !asked.current.has(place))
                loadPlace(place, generation.current);
        }
    }, [lines, search, loadPlace]);

    // Keep the open rows (collections gone from their library left out).
    const storeOpen = useCallback(
        (next: ReadonlySet<string>) => {
            services.settings.evoSidebarOpen = keepOpenRows(
                next,
                libraries ?? [],
            );
            ff(services.saveSettings(), "Failed to save settings");
        },
        [libraries],
    );

    const toggle = useCallback(
        (line: FolderLine, to?: boolean) => {
            if (!line.arrow) return;
            const want = to ?? !line.open;
            if (want === line.open) return;
            if (search && line.kind === "library") {
                setSearchFolded((current) => {
                    const next = new Set(current);
                    if (want) next.delete(line.libraryID);
                    else next.add(line.libraryID);
                    return next;
                });
                return;
            }
            const next = new Set(open);
            if (want) next.add(line.id);
            else next.delete(line.id);
            setOpen(next);
            storeOpen(next);
        },
        [search, open, storeOpen],
    );

    // The window of lines on screen.
    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const measure = () =>
            setView({ top: el.scrollTop, height: el.clientHeight });
        measure();
        const obs = new ResizeObserver(measure);
        obs.observe(el);
        return () => obs.disconnect();
    }, []);
    const offsets = useMemo(() => lineOffsets(lines), [lines]);
    const { start, end } = windowOf(
        offsets,
        view.top - LIST_PADDING,
        view.height,
    );
    const onScroll = useCallback(() => {
        const el = scrollRef.current;
        if (el) setView({ top: el.scrollTop, height: el.clientHeight });
    }, []);

    // The selection goes when its line does.
    useEffect(() => {
        if (selected && !lines.some((l) => l.id === selected))
            setSelected(null);
    }, [lines, selected]);

    /** Bring a line into view (arrow keys). */
    const showLine = (index: number) => {
        const el = scrollRef.current;
        if (!el) return;
        const top = (offsets[index] ?? 0) + LIST_PADDING;
        const bottom = (offsets[index + 1] ?? 0) + LIST_PADDING;
        if (top < el.scrollTop) el.scrollTop = top;
        else if (bottom > el.scrollTop + el.clientHeight)
            el.scrollTop = bottom - el.clientHeight;
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        const at = lines.findIndex((l) => l.id === selected);
        const line = lines[at];
        const step = (dir: 1 | -1) => {
            let i = at < 0 ? (dir > 0 ? -1 : lines.length) : at;
            do i += dir;
            while (i >= 0 && i < lines.length && !selectable(lines[i]));
            const next = lines[i];
            if (!next) return;
            setSelected(next.id);
            showLine(i);
        };
        if (e.key === "ArrowDown") step(1);
        else if (e.key === "ArrowUp") step(-1);
        else if (e.key === "ArrowRight" && isFolder(line)) {
            if (line.arrow && !line.open) toggle(line, true);
            else step(1);
        } else if (e.key === "ArrowLeft" && line) {
            if (isFolder(line) && line.open) toggle(line, false);
            else {
                // To the row this one is in (the library at the top).
                const libraryID =
                    line.kind === "card"
                        ? line.row.libraryID
                        : isFolder(line) && line.kind !== "library"
                          ? line.libraryID
                          : null;
                const parent =
                    line.parent ??
                    (libraryID !== null ? `lib:${libraryID}` : null);
                const i = lines.findIndex((l) => l.id === parent);
                if (i >= 0) {
                    setSelected(lines[i]!.id);
                    showLine(i);
                }
            }
        } else if (e.key === "Enter" && line) {
            if (line.kind === "card") openCard(services.app, line.row);
            else if (isFolder(line)) toggle(line);
        } else return;
        e.preventDefault();
    };

    /** Open the Obsidian-native sort menu with the item sort options. */
    const handleSortMenu = useCallback(
        (e: React.MouseEvent) => {
            const menu = new Menu();
            for (const opt of ITEM_SORT_OPTIONS) {
                menu.addItem((item) =>
                    item
                        .setTitle(opt.label)
                        .setChecked(itemSort === opt.value)
                        .onClick(() => {
                            setItemSort(opt.value);
                            services.settings.treeItemSort = opt.value;
                            ff(
                                services.saveSettings(),
                                "Failed to save settings",
                            );
                        }),
                );
            }
            menu.showAtMouseEvent(e.nativeEvent);
        },
        [itemSort],
    );

    const tokens = search && term.trim() ? search.tokens : [];
    const searching = !!term.trim();
    const shown = lines.slice(start, end);

    return (
        <div className="zotflow-tree-view-layout">
            <div className="zotflow-tree-view-header">
                <div className="search-input-container global-search-input-container">
                    <input
                        ref={searchInputRef}
                        placeholder="Search all libraries..."
                        type="search"
                        value={term}
                        className="zotflow-tree-view-search-input"
                        onChange={(e) => setTerm(e.target.value)}
                    />
                    {term && (
                        // Obsidian's own clear button (a div, as Obsidian's).
                        <div
                            role="button"
                            className="search-input-clear-button"
                            aria-label="Clear search"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                                setTerm("");
                                searchInputRef.current?.focus();
                            }}
                        />
                    )}
                </div>
                <div
                    className="clickable-icon"
                    aria-label="Change sort order"
                    onClick={handleSortMenu}
                >
                    <ObsidianIcon icon="arrow-up-narrow-wide" />
                </div>
            </div>
            <div
                className="zotflow-evo-sb"
                ref={scrollRef}
                tabIndex={0}
                role="tree"
                onScroll={onScroll}
                onKeyDown={onKeyDown}
            >
                {!libraries && (
                    <div className="zotflow-evo-sb-loading">
                        <ObsidianIcon icon="loader" className="zotflow-spin" />
                    </div>
                )}
                {libraries && !libraries.length && (
                    <div className="zotflow-evo-sb-empty">
                        No Zotero library synced yet.
                    </div>
                )}
                {libraries && searching && !search && (
                    <div className="zotflow-evo-sb-empty">Searching…</div>
                )}
                {libraries && (!searching || search) && (
                    <div
                        className="zotflow-evo-sb-lines"
                        style={
                            {
                                "--zotflow-evo-sb-before": `${offsets[start] ?? 0}px`,
                                "--zotflow-evo-sb-after": `${(offsets[offsets.length - 1] ?? 0) - (offsets[end] ?? 0)}px`,
                            } as React.CSSProperties
                        }
                    >
                        {shown.map((line) => (
                            <SidebarLineView
                                key={line.id}
                                line={line}
                                indent={lib.indent}
                                selected={line.id === selected}
                                tokens={tokens}
                                syncFailed={
                                    line.kind === "library"
                                        ? syncHealth.get(line.libraryID)
                                              ?.message
                                        : undefined
                                }
                                onSelect={() => setSelected(line.id)}
                                onToggle={() => {
                                    if (isFolder(line)) toggle(line);
                                }}
                                onOpen={() => {
                                    if (line.kind === "card")
                                        openCard(services.app, line.row);
                                }}
                                onMenu={(e) => {
                                    if (isFolder(line)) {
                                        // Ctrl/Cmd+right-click opens a collection in a tab.
                                        if (
                                            line.kind === "collection" &&
                                            openCollectionFromTree(
                                                {
                                                    data: {
                                                        nodeType: "collection",
                                                        libraryID:
                                                            line.libraryID,
                                                        key: line.key ?? "",
                                                    },
                                                },
                                                e,
                                            )
                                        )
                                            return;
                                        showFolderMenu(line, e.nativeEvent);
                                    } else if (line.kind === "card") {
                                        showCardMenu(
                                            services.app,
                                            line,
                                            e.nativeEvent,
                                        );
                                    }
                                }}
                                onMiddle={(e) => {
                                    if (
                                        line.kind === "collection" &&
                                        openCollectionFromTree(
                                            {
                                                data: {
                                                    nodeType: "collection",
                                                    libraryID: line.libraryID,
                                                    key: line.key ?? "",
                                                },
                                            },
                                            e,
                                        )
                                    )
                                        e.preventDefault();
                                }}
                            />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};
