/**
 * ZotFlow Evo (beta.42): `utils/evo-sidebar-model.ts` — what the sidebar's
 * library tree shows, line by line, and which lines are on screen.
 */
import { describe, expect, it } from "vitest";

import {
    CARD_HEIGHT,
    DIVIDER_HEIGHT,
    ROW_HEIGHT,
    WIDE_CARD_HEIGHT,
    itemSortSpec,
    lineHeight,
    lineOffsets,
    placeScope,
    placesToRefresh,
    revealTarget,
    searchLines,
    treeLines,
    windowOf,
} from "utils/evo-sidebar-model";

import { collectionAncestors } from "utils/evo-library-model";

import type { EvoItemRow } from "utils/evo-library-model";
import type { SidebarLine, TreeInput } from "utils/evo-sidebar-model";
import type {
    EvoCollectionNode,
    EvoLibraryNode,
} from "worker/services/evo-library";

function coll(
    libraryID: number,
    key: string,
    name: string,
    children: EvoCollectionNode[] = [],
): EvoCollectionNode {
    return { libraryID, key, name, children };
}

function lib(
    libraryID: number,
    name: string,
    collections: EvoCollectionNode[],
): EvoLibraryNode {
    return { libraryID, name, collections, trashedCollections: [] };
}

function row(
    libraryID: number,
    key: string,
    extra: Partial<EvoItemRow> = {},
): EvoItemRow {
    return {
        libraryID,
        key,
        itemType: "journalArticle",
        title: key,
        creator: "",
        creatorSort: "",
        firstCreator: "",
        year: "",
        date: "",
        publication: "",
        publisher: "",
        dateAdded: "",
        dateModified: "",
        citationKey: "",
        attachment: null,
        attachmentCount: 0,
        annotationCount: 0,
        tags: [],
        ...extra,
    };
}

const LIBRARIES = [
    lib(1, "My Library", [
        coll(1, "A", "Alpha", [coll(1, "A1", "Inner")]),
        coll(1, "B", "Beta"),
        coll(1, "C", "Gamma"),
    ]),
    lib(2, "Group", [coll(2, "G", "Shared")]),
];

function input(extra: Partial<TreeInput> = {}): TreeInput {
    return {
        libraries: LIBRARIES,
        pinned: [],
        orders: {},
        open: new Set(),
        counts: {},
        items: new Map(),
        sort: { column: "title", descending: false },
        recentlyRead: { library: false, all: false },
        indent: false,
        ...extra,
    };
}

/** The lines as text: depth by indentation, the arrow, the name or title. */
function show(lines: SidebarLine[]): string[] {
    return lines.map((l) => {
        const pad = "  ".repeat(l.depth);
        if (l.kind === "divider") return "----";
        if (l.kind === "note") return `${pad}(${l.text})`;
        if (l.kind === "card")
            return `${pad}* ${l.row.title}${l.collections ? ` [${l.collections.join(", ")}]` : ""}`;
        const arrow = !l.arrow ? " " : l.open ? "v" : ">";
        const count = l.count !== undefined ? ` (${l.count})` : "";
        return `${pad}${arrow} ${l.name}${count}`;
    });
}

describe("the tree's lines", () => {
    it("libraries start folded, in the browser's order", () => {
        expect(show(treeLines(input()))).toEqual(["> My Library", "> Group"]);
    });

    it("an open library: its collections, then the Trash; Unfiled Items only when there are any", () => {
        const open = new Set(["lib:1"]);
        expect(show(treeLines(input({ open })))).toEqual([
            "v My Library",
            "> Alpha",
            "  Beta",
            "  Gamma",
            "  Trash",
            "> Group",
        ]);
        const counts = { "unfiled:1": 2, "trash:1": 1 };
        expect(show(treeLines(input({ open, counts })))).toEqual([
            "v My Library",
            "> Alpha",
            "  Beta",
            "  Gamma",
            "> Unfiled Items",
            "> Trash",
            "> Group",
        ]);
    });

    it("a collection has an arrow when it holds sub-collections or items", () => {
        const lines = treeLines(
            input({ open: new Set(["lib:1"]), counts: { "1:B": 3 } }),
        );
        expect(show(lines).slice(1, 4)).toEqual([
            "> Alpha",
            "> Beta",
            "  Gamma",
        ]);
    });

    it("an open collection, flat: its items first as cards, sorted, then its sub-collections", () => {
        const open = new Set(["lib:1", "1:A"]);
        const items = new Map([["1:A", [row(1, "Zeta"), row(1, "Eta")]]]);
        const lines = treeLines(input({ open, counts: { "1:A": 2 }, items }));
        // After "Inner", at its height, they would read as Inner's.
        expect(show(lines).slice(0, 5)).toEqual([
            "v My Library",
            "v Alpha",
            "  * Eta",
            "  * Zeta",
            "    Inner",
        ]);
        const down = treeLines(
            input({
                open,
                counts: { "1:A": 2 },
                items,
                sort: { column: "title", descending: true },
            }),
        );
        expect(show(down).slice(2, 4)).toEqual(["  * Zeta", "  * Eta"]);
    });

    it("an open collection, indented: its sub-collections first, as folders", () => {
        const open = new Set(["lib:1", "1:A"]);
        const items = new Map([["1:A", [row(1, "Zeta"), row(1, "Eta")]]]);
        const lines = treeLines(
            input({ open, counts: { "1:A": 2 }, items, indent: true }),
        );
        expect(show(lines).slice(0, 5)).toEqual([
            "v My Library",
            "v Alpha",
            "    Inner",
            "  * Eta",
            "  * Zeta",
        ]);
    });

    it("an open collection not read yet says so; an empty one too", () => {
        const open = new Set(["lib:1", "1:B"]);
        expect(
            show(treeLines(input({ open, counts: { "1:B": 1 } }))).slice(2, 4),
        ).toEqual(["v Beta", "  (Loading…)"]);
        const items = new Map([["1:B", []]]);
        expect(
            show(treeLines(input({ open, counts: { "1:B": 1 }, items }))).slice(
                2,
                4,
            ),
        ).toEqual(["v Beta", "  (No items)"]);
    });

    it("an open collection with sub-collections and no items of its own lists only those", () => {
        const lines = treeLines(input({ open: new Set(["lib:1", "1:A"]) }));
        expect(show(lines).slice(1, 4)).toEqual([
            "v Alpha",
            "    Inner",
            "  Beta",
        ]);
    });

    it("a collection opened without an arrow stays closed", () => {
        const lines = treeLines(input({ open: new Set(["lib:1", "1:C"]) }));
        expect(show(lines)).toContain("  Gamma");
        expect(lines.find((l) => l.id === "1:C")).toMatchObject({
            open: false,
            arrow: false,
        });
    });

    it("the collections are in the order dragged in the browser", () => {
        const orders = { "1:": ["C", "A"] };
        const lines = treeLines(input({ open: new Set(["lib:1"]), orders }));
        expect(show(lines).slice(1, 4)).toEqual([
            "  Gamma",
            "> Alpha",
            "  Beta",
        ]);
    });

    it("pinned collections come first, above a rule, and leave their library", () => {
        const lines = treeLines(
            input({ open: new Set(["lib:1"]), pinned: ["1:B", "2:G"] }),
        );
        expect(show(lines)).toEqual([
            "  Beta",
            "  Shared",
            "----",
            "v My Library",
            "> Alpha",
            "  Gamma",
            "  Trash",
            "> Group",
        ]);
    });

    it("Recently Read: first under each library, and of all after the pinned ones (settings)", () => {
        const lines = treeLines(
            input({
                open: new Set(["lib:2"]),
                recentlyRead: { library: true, all: true },
            }),
        );
        expect(show(lines)).toEqual([
            "> Recently Read",
            "----",
            "> My Library",
            "v Group",
            "> Recently Read",
            "  Shared",
            "  Trash",
        ]);
        expect(lines[0]).toMatchObject({
            id: "recent:all",
            kind: "place",
            place: "recent",
        });
    });

    it("Recently Read lists by when it was read, whatever the sort", () => {
        const items = new Map([
            // By title the other way round.
            [
                "recent:1",
                [
                    row(1, "Aardvark", { lastRead: 1 }),
                    row(1, "Zebra", { lastRead: 9 }),
                ],
            ],
        ]);
        const lines = treeLines(
            input({
                open: new Set(["lib:1", "recent:1"]),
                items,
                recentlyRead: { library: true, all: false },
            }),
        );
        expect(show(lines).slice(2, 4)).toEqual(["  * Zebra", "  * Aardvark"]);
    });

    it("the same item in two collections is two cards with their own ids", () => {
        const open = new Set(["lib:1", "1:B", "1:C"]);
        const items = new Map([
            ["1:B", [row(1, "Same")]],
            ["1:C", [row(1, "Same")]],
        ]);
        const cards = treeLines(
            input({ open, counts: { "1:B": 1, "1:C": 1 }, items }),
        ).filter((l) => l.kind === "card");
        expect(cards.map((c) => c.id)).toEqual(["1:B/1:Same", "1:C/1:Same"]);
        expect(cards.map((c) => (c.kind === "card" ? c.place : ""))).toEqual([
            "1:B",
            "1:C",
        ]);
    });
});

describe("the subdued line along what is inside an open row", () => {
    const open = new Set(["lib:1", "1:A", "1:A1"]);
    const items = new Map([
        ["1:A", [row(1, "I1"), row(1, "I2")]],
        ["1:A1", [row(1, "J1")]],
    ]);
    const counts = { "1:A": 2, "1:A1": 1 };
    const pieces = (lines: SidebarLine[]) =>
        lines.map((l) =>
            l.guides
                .map(
                    (g) => `${g.level}${g.start ? "s" : ""}${g.end ? "e" : ""}`,
                )
                .join(" "),
        );

    it("flat: one piece, on lines inside an open row without an arrow of their own, joined along the same parent", () => {
        const lines = treeLines(input({ open, counts, items }));
        expect(show(lines).slice(0, 6)).toEqual([
            "v My Library",
            "v Alpha",
            "  * I1",
            "  * I2",
            "  v Inner",
            "    * J1",
        ]);
        expect(pieces(lines).slice(0, 6)).toEqual([
            "",
            "",
            "0s",
            "0e",
            "",
            "0se",
        ]);
    });

    it("indented: a piece at each depth above, joined while the lines stay deeper", () => {
        const lines = treeLines(input({ open, counts, items, indent: true }));
        expect(pieces(lines).slice(0, 6)).toEqual([
            "",
            "",
            "0s",
            "0 1se",
            "0",
            "0e",
        ]);
    });
});

describe("the search's lines", () => {
    const rows = [
        row(2, "G-hit", { collections: ["G"] }),
        row(1, "Best", { collections: ["C", "A1", "gone"] }),
        row(1, "Second"),
    ];

    it("results under their libraries (in the browser's order), best first, with their collections in the tree's order", () => {
        const lines = searchLines(LIBRARIES, rows, new Set(), {});
        expect(show(lines)).toEqual([
            "v My Library (2)",
            "* Best [Inner, Gamma]",
            "* Second []",
            "v Group (1)",
            "* G-hit [Shared]",
        ]);
        const best = lines[1];
        expect(best?.kind === "card" && best.firstCollectionKey).toBe("A1");
        const second = lines[2];
        expect(
            second?.kind === "card" && second.firstCollectionKey,
        ).toBeUndefined();
    });

    it("a library can be folded; one without results is left out", () => {
        const lines = searchLines(LIBRARIES, rows.slice(1), new Set([1]), {});
        expect(show(lines)).toEqual(["> My Library (2)"]);
    });

    it("says so when nothing matched", () => {
        expect(show(searchLines(LIBRARIES, [], new Set(), {}))).toEqual([
            "(No results)",
        ]);
    });
});

describe("where a card's item is shown in the library browser", () => {
    it("where it is listed; a search's result in its first collection, else its library", () => {
        expect(revealTarget({ place: "1:ABC" })).toEqual({
            collectionKey: "ABC",
            where: {},
        });
        expect(revealTarget({ place: "unfiled:1" })).toEqual({
            collectionKey: null,
            where: {},
        });
        expect(revealTarget({ place: "trash:1" })).toEqual({
            collectionKey: null,
            where: { trash: true },
        });
        expect(revealTarget({ place: "recent:1" })).toEqual({
            collectionKey: null,
            where: { recent: "library" },
        });
        expect(revealTarget({ place: "recent:all" })).toEqual({
            collectionKey: null,
            where: { recent: "all" },
        });
        expect(revealTarget({ place: "", firstCollectionKey: "K" })).toEqual({
            collectionKey: "K",
            where: {},
        });
        expect(revealTarget({ place: "" })).toEqual({
            collectionKey: null,
            where: {},
        });
    });
});

describe("what a place lists", () => {
    it("a collection's own items; Unfiled Items, the trash, Recently Read", () => {
        expect(placeScope("1:ABC")).toEqual({
            libraryID: 1,
            collectionKey: "ABC",
            subcollections: false,
        });
        expect(placeScope("unfiled:3")).toMatchObject({
            libraryID: 3,
            collectionKey: null,
            unfiled: true,
        });
        expect(placeScope("trash:3")).toMatchObject({
            libraryID: 3,
            collectionKey: null,
            trash: true,
        });
        expect(placeScope("recent:3")).toMatchObject({
            libraryID: 3,
            recent: "library",
        });
        expect(placeScope("recent:all")).toMatchObject({ recent: "all" });
        expect(placeScope("lib:1")).toBeNull();
        expect(placeScope("divider")).toBeNull();
    });

    it("the sort setting as the tables' sort", () => {
        expect(itemSortSpec("title-asc")).toEqual({
            column: "title",
            descending: false,
        });
        expect(itemSortSpec("title-desc")).toEqual({
            column: "title",
            descending: true,
        });
        expect(itemSortSpec("modified-new")).toEqual({
            column: "dateModified",
            descending: true,
        });
        expect(itemSortSpec("modified-old")).toEqual({
            column: "dateModified",
            descending: false,
        });
        expect(itemSortSpec("added-new")).toEqual({
            column: "dateAdded",
            descending: true,
        });
        expect(itemSortSpec("added-old")).toEqual({
            column: "dateAdded",
            descending: false,
        });
    });
});

describe("which lines are on screen", () => {
    const lines = [
        ...treeLines(input({ pinned: ["1:B"] })),
        ...searchLines(
            LIBRARIES,
            [row(1, "x", { collections: ["B"] }), row(1, "y")],
            new Set(),
            {},
        ),
    ];

    it("heights: rows, cards, a search's card with its collections, the rule", () => {
        expect(lines.map(lineHeight)).toEqual([
            ROW_HEIGHT,
            DIVIDER_HEIGHT,
            ROW_HEIGHT,
            ROW_HEIGHT,
            ROW_HEIGHT,
            WIDE_CARD_HEIGHT,
            CARD_HEIGHT,
        ]);
        expect(lineOffsets(lines)).toEqual([0, 24, 37, 61, 85, 109, 169, 211]);
    });

    it("the lines that reach into the view, with some more on either side", () => {
        const offsets = [0, 24, 48, 72, 96, 120];
        expect(windowOf(offsets, 0, 30, 0)).toEqual({ start: 0, end: 2 });
        expect(windowOf(offsets, 24, 24, 0)).toEqual({ start: 1, end: 2 });
        expect(windowOf(offsets, 25, 24, 0)).toEqual({ start: 1, end: 3 });
        expect(windowOf(offsets, 50, 10, 30)).toEqual({ start: 0, end: 4 });
        expect(windowOf(offsets, 500, 100, 0)).toEqual({ start: 5, end: 5 });
        expect(windowOf([0], 0, 100)).toEqual({ start: 0, end: 0 });
    });
});

describe("collectionAncestors (Open in library unfolds the way to the collection)", () => {
    const parents = new Map<string, string | null>([
        ["1:TOP", null],
        ["1:MID", "TOP"],
        ["1:LEAF", "MID"],
        ["2:LEAF", null],
        ["1:LOOPA", "LOOPB"],
        ["1:LOOPB", "LOOPA"],
    ]);

    it("nearest first, in the collection's own library", () => {
        expect(collectionAncestors(parents, 1, "LEAF")).toEqual([
            "1:MID",
            "1:TOP",
        ]);
        expect(collectionAncestors(parents, 2, "LEAF")).toEqual([]);
        expect(collectionAncestors(parents, 1, "TOP")).toEqual([]);
        expect(collectionAncestors(parents, 1, "NOSUCH")).toEqual([]);
    });

    it("stops at a cycle", () => {
        expect(collectionAncestors(parents, 1, "LOOPA")).toEqual([
            "1:LOOPB",
            "1:LOOPA",
        ]);
    });
});

describe("placesToRefresh (an item's fields changed, or an item was read)", () => {
    const items = new Map<string, EvoItemRow[]>([
        ["1:A", [row(1, "NOTE0001", { itemType: "note" }), row(1, "BOOK0001")]],
        ["1:B", [row(1, "BOOK0001")]],
        ["2:G", [row(2, "NOTE0001", { itemType: "note" })]],
        ["recent:1", [row(1, "BOOK0002")]],
        ["recent:all", []],
        ["1:CLOSED", [row(1, "NOTE0001", { itemType: "note" })]],
    ]);
    const open = new Set(["1:A", "1:B", "2:G", "recent:1", "recent:all"]);

    it("the open lists showing the item, in its own library", () => {
        expect(
            placesToRefresh(items, open, new Set(["1:NOTE0001"]), false),
        ).toEqual(["1:A"]);
        expect(
            placesToRefresh(items, open, new Set(["1:BOOK0001"]), false),
        ).toEqual(["1:A", "1:B"]);
    });

    it("nothing for an item no open list shows (a child note typed in a source note)", () => {
        expect(
            placesToRefresh(items, open, new Set(["1:CHILD001"]), false),
        ).toEqual([]);
    });

    it("a read: the Recently Read lists that are open", () => {
        expect(placesToRefresh(items, open, new Set(), true)).toEqual([
            "recent:1",
            "recent:all",
        ]);
        expect(
            placesToRefresh(items, new Set(["1:A"]), new Set(), true),
        ).toEqual([]);
    });
});
