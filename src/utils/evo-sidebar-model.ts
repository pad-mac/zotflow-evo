/**
 * ZotFlow Evo (fork, beta.42): what the sidebar's library tree shows, line
 * by line. The libraries and their collections come in the library
 * browser's order (pinned collections first, My Library before the groups,
 * collections as dragged there); an open collection lists its
 * sub-collections, then its items as cards. Under each library, after its
 * collections: Unfiled Items (when there are any) and the Trash. A search
 * lists its results as cards under the libraries that have any. Also which
 * lines are on screen (the list is drawn in a window). Pure; the view is
 * `ui/tree-view/TreeView.tsx`. See FORK.md.
 */
import {
    RECENT_SORT,
    collectionId,
    orderTree,
    sortRows,
    splitPinned,
} from "utils/evo-library-model";

import type { ItemSortOrder } from "settings/types";
import type { EvoItemRow, SortSpec } from "utils/evo-library-model";
import type {
    EvoCollectionNode,
    EvoLibraryNode,
    EvoScope,
} from "worker/services/evo-library";

/** A piece of the subdued line along what is inside an open row: at a depth's arrow. */
export interface GuidePiece {
    level: number;
    /** The line starts (round end) at this line, or ends at it. */
    start: boolean;
    end: boolean;
}

interface LineBase {
    /** Unique among the lines (the React key, the selection). */
    id: string;
    depth: number;
    /** The open row this line is inside, if any (guides join along it). */
    parent: string | null;
    guides: GuidePiece[];
}

/** A row that opens: a library, a collection, Unfiled Items, the Trash, Recently Read. */
export interface FolderLine extends LineBase {
    kind: "library" | "collection" | "place";
    libraryID: number;
    /** The collection's key (collections only). */
    key?: string;
    /** Which list it is (places only). */
    place?: "unfiled" | "trash" | "recent";
    name: string;
    arrow: boolean;
    open: boolean;
    /** How many results it holds (a library in a search). */
    count?: number;
}

/** An item, as a card: its title, then creator, year and type. */
export interface CardLine extends LineBase {
    kind: "card";
    row: EvoItemRow;
    /** Where it is listed: a collection, or a place (`placeScope()`); "" in a search. */
    place: string;
    /** In a search: the collections it is in, by name, in the tree's order. */
    collections?: string[];
    /** In a search: the key of the first of them ("Open in library" shows it there). */
    firstCollectionKey?: string;
}

/** A quiet line: "Loading…", "No items", "No results". */
export interface NoteLine extends LineBase {
    kind: "note";
    text: string;
}

/** The rule under the pinned collections. */
export interface DividerLine extends LineBase {
    kind: "divider";
}

export type SidebarLine = FolderLine | CardLine | NoteLine | DividerLine;

/** Heights in pixels: the view's CSS draws them so (`.zotflow-evo-sb-*`). */
export const ROW_HEIGHT = 24;
export const CARD_HEIGHT = 42;
/** A search's card, with the line of its collections. */
export const WIDE_CARD_HEIGHT = 60;
export const DIVIDER_HEIGHT = 13;

export function lineHeight(line: SidebarLine): number {
    if (line.kind === "divider") return DIVIDER_HEIGHT;
    if (line.kind !== "card") return ROW_HEIGHT;
    return line.collections?.length ? WIDE_CARD_HEIGHT : CARD_HEIGHT;
}

/** The library row's id ("lib:1"): libraries start folded. */
export function libraryRowId(libraryID: number): string {
    return `lib:${libraryID}`;
}

/**
 * What a place lists, by its id: a collection ("1:KEY", its own items, not
 * those of the collections inside it), "unfiled:1", "trash:1", "recent:1",
 * "recent:all". Null for anything else.
 */
export function placeScope(id: string): EvoScope | null {
    if (id === "recent:all")
        return {
            libraryID: 0,
            collectionKey: null,
            subcollections: false,
            recent: "all",
        };
    const m = /^(unfiled|trash|recent|lib):(\d+)$/.exec(id);
    if (m) {
        const libraryID = Number(m[2]);
        const base = { libraryID, collectionKey: null, subcollections: false };
        if (m[1] === "unfiled") return { ...base, unfiled: true };
        if (m[1] === "trash") return { ...base, trash: true };
        if (m[1] === "recent") return { ...base, recent: "library" };
        return null;
    }
    const c = /^(\d+):(.+)$/.exec(id);
    if (!c) return null;
    return {
        libraryID: Number(c[1]),
        collectionKey: c[2]!,
        subcollections: false,
    };
}

/** The sidebar's item order (settings) as the tables' sort. */
export function itemSortSpec(order: ItemSortOrder): SortSpec {
    switch (order) {
        case "title-desc":
            return { column: "title", descending: true };
        case "modified-new":
            return { column: "dateModified", descending: true };
        case "modified-old":
            return { column: "dateModified", descending: false };
        case "added-new":
            return { column: "dateAdded", descending: true };
        case "added-old":
            return { column: "dateAdded", descending: false };
        default:
            return { column: "title", descending: false };
    }
}

export interface TreeInput {
    /** In the browser's order (My Library first). */
    libraries: readonly EvoLibraryNode[];
    pinned: readonly string[];
    orders: Readonly<Record<string, string[]>>;
    /** Open rows: `libraryRowId()`, collection ids, place ids. */
    open: ReadonlySet<string>;
    /** Items per collection or place (`EvoLibraryService.sidebarCounts()`). */
    counts: Readonly<Record<string, number>>;
    /** The items of the open places that have been read. */
    items: ReadonlyMap<string, readonly EvoItemRow[]>;
    sort: SortSpec;
    recentlyRead: { library: boolean; all: boolean };
    /** Sub-collections indented (the library browser's setting). */
    indent: boolean;
}

type Draft =
    | Omit<FolderLine, "guides">
    | Omit<CardLine, "guides">
    | Omit<NoteLine, "guides">
    | Omit<DividerLine, "guides">;

/** The lines of the tree (no search). */
export function treeLines(input: TreeInput): SidebarLine[] {
    const { open, counts, items } = input;
    const out: Draft[] = [];

    const cards = (place: string, depth: number) => {
        const rows = items.get(place);
        if (!rows) {
            out.push({
                kind: "note",
                id: `${place}/loading`,
                depth,
                parent: place,
                text: "Loading…",
            });
            return;
        }
        if (!rows.length) {
            out.push({
                kind: "note",
                id: `${place}/empty`,
                depth,
                parent: place,
                text: "No items",
            });
            return;
        }
        const sort = place.startsWith("recent:") ? RECENT_SORT : input.sort;
        for (const row of sortRows(rows, sort)) {
            out.push({
                kind: "card",
                id: `${place}/${row.libraryID}:${row.key}`,
                depth,
                parent: place,
                row,
                place,
            });
        }
    };

    const collection = (
        node: EvoCollectionNode,
        depth: number,
        parent: string | null,
    ) => {
        const id = collectionId(node.libraryID, node.key);
        const arrow = node.children.length > 0 || (counts[id] ?? 0) > 0;
        const isOpen = arrow && open.has(id);
        out.push({
            kind: "collection",
            id,
            depth,
            parent,
            libraryID: node.libraryID,
            key: node.key,
            name: node.name,
            arrow,
            open: isOpen,
        });
        if (!isOpen) return;
        const own = () => {
            if ((counts[id] ?? 0) > 0) cards(id, depth + 1);
        };
        // Flat, a collection's own items come first: listed after a
        // sub-collection, at its height, they would read as that one's.
        // Indented, its sub-collections come first, as folders do.
        if (!input.indent) own();
        for (const child of node.children) collection(child, depth + 1, id);
        if (input.indent) own();
    };

    const place = (
        id: string,
        libraryID: number,
        which: "unfiled" | "trash" | "recent",
        name: string,
    ) => {
        // Recently Read is not counted ahead: it may turn out empty.
        const arrow = which === "recent" || (counts[id] ?? 0) > 0;
        const isOpen = arrow && open.has(id);
        out.push({
            kind: "place",
            id,
            depth: 0,
            parent: null,
            libraryID,
            place: which,
            name,
            arrow,
            open: isOpen,
        });
        if (isOpen) cards(id, 1);
    };

    const { pinned, trees } = splitPinned(input.libraries, input.pinned);
    if (pinned.length || input.recentlyRead.all) {
        for (const node of pinned) {
            collection(
                {
                    ...node,
                    children: orderTree(
                        node.children,
                        input.orders,
                        node.libraryID,
                        node.key,
                    ),
                },
                0,
                null,
            );
        }
        if (input.recentlyRead.all)
            place("recent:all", 0, "recent", "Recently Read");
        out.push({ kind: "divider", id: "divider", depth: 0, parent: null });
    }
    input.libraries.forEach((lib, i) => {
        const id = libraryRowId(lib.libraryID);
        const isOpen = open.has(id);
        out.push({
            kind: "library",
            id,
            depth: 0,
            parent: null,
            libraryID: lib.libraryID,
            name: lib.name,
            // The trash is always under it.
            arrow: true,
            open: isOpen,
        });
        if (!isOpen) return;
        if (input.recentlyRead.library)
            place(
                `recent:${lib.libraryID}`,
                lib.libraryID,
                "recent",
                "Recently Read",
            );
        const top = orderTree(
            trees[i] ?? [],
            input.orders,
            lib.libraryID,
            null,
        );
        for (const node of top) collection(node, 0, null);
        if ((counts[`unfiled:${lib.libraryID}`] ?? 0) > 0)
            place(
                `unfiled:${lib.libraryID}`,
                lib.libraryID,
                "unfiled",
                "Unfiled Items",
            );
        place(`trash:${lib.libraryID}`, lib.libraryID, "trash", "Trash");
    });
    return withGuides(out, input.indent);
}

/**
 * The search's lines: under each library that has results (in the given
 * order), its results as cards, best first, each with the collections it
 * is in. `folded`: libraries folded in the results.
 */
export function searchLines(
    libraries: readonly EvoLibraryNode[],
    rows: readonly EvoItemRow[],
    folded: ReadonlySet<number>,
    orders: Readonly<Record<string, string[]>>,
): SidebarLine[] {
    const out: Draft[] = [];
    for (const lib of libraries) {
        const own = rows.filter((r) => r.libraryID === lib.libraryID);
        if (!own.length) continue;
        // Collection names in the order the tree shows them.
        const names = new Map<
            string,
            { key: string; name: string; rank: number }
        >();
        const walk = (nodes: EvoCollectionNode[]) => {
            for (const n of nodes) {
                names.set(n.key, {
                    key: n.key,
                    name: n.name,
                    rank: names.size,
                });
                walk(n.children);
            }
        };
        walk(orderTree(lib.collections, orders, lib.libraryID, null));
        const id = libraryRowId(lib.libraryID);
        const isOpen = !folded.has(lib.libraryID);
        out.push({
            kind: "library",
            id,
            depth: 0,
            parent: null,
            libraryID: lib.libraryID,
            name: lib.name,
            arrow: true,
            open: isOpen,
            count: own.length,
        });
        if (!isOpen) continue;
        for (const row of own) {
            const inside = (row.collections ?? [])
                .flatMap((key) => {
                    const found = names.get(key);
                    return found ? [found] : [];
                })
                .sort((a, b) => a.rank - b.rank);
            out.push({
                kind: "card",
                id: `search/${row.libraryID}:${row.key}`,
                depth: 0,
                parent: null,
                row,
                place: "",
                collections: inside.map((c) => c.name),
                ...(inside[0] ? { firstCollectionKey: inside[0].key } : {}),
            });
        }
    }
    if (!out.length)
        out.push({
            kind: "note",
            id: "search/none",
            depth: 0,
            parent: null,
            text: "No results",
        });
    return withGuides(out, false);
}

/**
 * The subdued line along the inside of open rows. Indented: a piece at the
 * arrow of each depth above the line, joined while the lines stay deeper.
 * Flat (every line starts at the same place): one piece in the arrow's
 * column, on lines inside an open row that have no arrow of their own,
 * joined along the same parent (a row with an arrow breaks it), as the
 * library browser draws it (`flatGuideMarks()`).
 */
function withGuides(lines: Draft[], indent: boolean): SidebarLine[] {
    const hasArrow = (l: Draft) =>
        (l.kind === "library" ||
            l.kind === "collection" ||
            l.kind === "place") &&
        l.arrow;
    if (indent) {
        return lines.map((line, i) => {
            const prev = lines[i - 1];
            const next = lines[i + 1];
            const guides: GuidePiece[] = [];
            for (let level = 0; level < line.depth; level++) {
                guides.push({
                    level,
                    start: !prev || prev.depth <= level,
                    end: !next || next.depth <= level,
                });
            }
            return { ...line, guides };
        });
    }
    const guided = lines.map(
        (l) => l.depth > 0 && l.parent !== null && !hasArrow(l),
    );
    return lines.map((line, i) => {
        if (!guided[i]) return { ...line, guides: [] };
        const joins = (j: number) =>
            !!guided[j] && lines[j]!.parent === line.parent;
        return {
            ...line,
            guides: [{ level: 0, start: !joins(i - 1), end: !joins(i + 1) }],
        };
    });
}

/**
 * Where "Open in library" shows a card's item: where the card is listed (a
 * collection, the library for Unfiled Items, the trash, Recently Read); a
 * search's result in the first collection it is in (in the tree's order),
 * else in its library.
 */
export function revealTarget(
    line: Pick<CardLine, "place" | "firstCollectionKey">,
): {
    collectionKey: string | null;
    where: { trash?: boolean; recent?: "library" | "all" };
} {
    const place = line.place;
    if (place.startsWith("trash:"))
        return { collectionKey: null, where: { trash: true } };
    if (place === "recent:all")
        return { collectionKey: null, where: { recent: "all" } };
    if (place.startsWith("recent:"))
        return { collectionKey: null, where: { recent: "library" } };
    if (place.startsWith("unfiled:")) return { collectionKey: null, where: {} };
    const own = /^\d+:(.+)$/.exec(place);
    if (own) return { collectionKey: own[1]!, where: {} };
    // A search's result: its first collection (the names are in tree order).
    return { collectionKey: line.firstCollectionKey ?? null, where: {} };
}

/**
 * The open lists to read again after a change that left the tree's shape
 * alone: those showing an item whose fields changed (`changed`, as
 * "libraryID:key": a note's text, typed in a source note every 2 s, comes
 * so), and with `read` the Recently Read lists. Lists not open are dropped
 * from the cache anyway when they are closed, so they are left out.
 */
export function placesToRefresh(
    items: ReadonlyMap<string, readonly EvoItemRow[]>,
    open: ReadonlySet<string>,
    changed: ReadonlySet<string>,
    read: boolean,
): string[] {
    const out: string[] = [];
    for (const [id, rows] of items) {
        if (!open.has(id)) continue;
        if (
            (read && id.startsWith("recent:")) ||
            rows.some((r) => changed.has(`${r.libraryID}:${r.key}`))
        )
            out.push(id);
    }
    return out;
}

/** Where each line starts (and, last, where the list ends), in pixels. */
export function lineOffsets(lines: readonly SidebarLine[]): number[] {
    const out = [0];
    for (const line of lines) out.push(out[out.length - 1]! + lineHeight(line));
    return out;
}

/**
 * The lines to draw for a view of `height` pixels scrolled to `top`, with
 * `overscan` pixels more on either side: `[start, end)` into the lines.
 */
export function windowOf(
    offsets: readonly number[],
    top: number,
    height: number,
    overscan = 240,
): { start: number; end: number } {
    const count = offsets.length - 1;
    if (count <= 0) return { start: 0, end: 0 };
    const from = Math.max(0, top - overscan);
    const to = top + height + overscan;
    // The first line that ends after `from`.
    let lo = 0;
    let hi = count;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid + 1]! <= from) lo = mid + 1;
        else hi = mid;
    }
    const start = lo;
    let end = start;
    while (end < count && offsets[end]! < to) end++;
    return { start, end };
}
