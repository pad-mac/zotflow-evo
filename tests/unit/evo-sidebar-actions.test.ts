/**
 * ZotFlow Evo (beta.42): `ui/tree-view/sidebar-actions.ts` — the sidebar's
 * right-click menus (no "Open in Zotero" or "Edit tags…"; "Open in library"
 * shows the item where it is listed) and what a card's drag carries.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
    showCardMenu,
    showFolderMenu,
    startCardDrag,
} from "ui/tree-view/sidebar-actions";
import { ZOTFLOW_CITATION_MIME } from "ui/editor/citation-helper";

import type { App } from "obsidian";
import type { EvoItemRow } from "utils/evo-library-model";
import type { CardLine, FolderLine } from "utils/evo-sidebar-model";

interface MenuEntry {
    title: string;
    click: () => unknown;
}

const state = vi.hoisted(() => ({
    menus: [] as { title: string; click: () => unknown }[][],
    revealed: [] as unknown[][],
    listed: [] as unknown[][],
    listRows: [] as { libraryID: number; key: string; itemType: string }[],
    batches: [] as unknown[],
    canEditNotes: true,
    collectionMenus: [] as unknown[],
}));

vi.mock("obsidian", async (original) => ({
    ...(await original<typeof import("obsidian")>()),
    Menu: class {
        private entries: MenuEntry[] = [];
        addItem(build: (item: unknown) => unknown) {
            const entry: MenuEntry = { title: "", click: () => undefined };
            const item = {
                setTitle(title: string) {
                    entry.title = title;
                    return item;
                },
                setIcon() {
                    return item;
                },
                onClick(fn: () => unknown) {
                    entry.click = fn;
                    return item;
                },
            };
            build(item);
            this.entries.push(entry);
            return this;
        }
        addSeparator() {
            return this;
        }
        showAtMouseEvent() {
            state.menus.push(this.entries);
        }
    },
}));
vi.mock("bridge", () => ({
    workerBridge: {
        evoLibrary: {
            listItems: (...args: unknown[]) => {
                state.listed.push(args);
                return Promise.resolve(state.listRows);
            },
        },
        createBatchNoteTask: (items: unknown) => {
            state.batches.push(items);
            return Promise.resolve("task-0001-abcd");
        },
    },
}));
vi.mock("services/services", () => ({
    services: {
        libraryCache: {
            canEditNotes: () => state.canEditNotes,
            isGroup: (id: number) => id !== 1,
        },
        notificationService: { notify: () => undefined },
        logService: { error: () => undefined },
    },
}));
vi.mock("ui/evo-library/actions", () => ({
    openItem: () => undefined,
    revealInLibrary: (...args: unknown[]) => {
        state.revealed.push(args);
        return Promise.resolve();
    },
}));
vi.mock("ui/evo-library/tree-hooks", () => ({
    addCollectionMenuItems: (_menu: unknown, node: unknown) =>
        state.collectionMenus.push(node),
}));
vi.mock("utils/viewer", () => ({
    openItemNote: () => Promise.resolve(),
    openItemNoteInEditor: () => Promise.resolve(),
}));

const app = {} as App;
const event = {} as MouseEvent;

function row(over: Partial<EvoItemRow> = {}): EvoItemRow {
    return {
        libraryID: 1,
        key: "ITEM0001",
        itemType: "book",
        title: "Gramophone, Film, Typewriter",
        creator: "Kittler",
        creatorSort: "kittler",
        firstCreator: "Friedrich Kittler",
        year: "1986",
        date: "1986",
        publication: "",
        publisher: "",
        dateAdded: "",
        dateModified: "",
        citationKey: "",
        attachment: "pdf",
        attachmentCount: 1,
        annotationCount: 0,
        tags: [],
        ...over,
    };
}

function card(
    over: Partial<EvoItemRow> = {},
    place = "1:MEDIA001",
    extra: Partial<CardLine> = {},
): CardLine {
    const r = row(over);
    return {
        kind: "card",
        id: `${place}/1:${r.key}`,
        depth: 1,
        parent: place,
        guides: [],
        row: r,
        place,
        ...extra,
    };
}

function folder(over: Partial<FolderLine>): FolderLine {
    return {
        kind: "collection",
        id: "1:MEDIA001",
        depth: 0,
        parent: null,
        guides: [],
        libraryID: 1,
        key: "MEDIA001",
        name: "Media",
        arrow: true,
        open: false,
        ...over,
    };
}

const titles = () => state.menus.at(-1)?.map((e) => e.title);
const click = async (title: string) => {
    await state.menus
        .at(-1)
        ?.find((e) => e.title === title)
        ?.click();
};

beforeEach(() => {
    state.menus = [];
    state.revealed = [];
    state.listed = [];
    state.listRows = [];
    state.batches = [];
    state.canEditNotes = true;
    state.collectionMenus = [];
});

describe("a card's menu", () => {
    it("an item: source note, Open in library, images, child note — no Open in Zotero, no Edit tags", () => {
        showCardMenu(app, card(), event);
        expect(titles()).toEqual([
            "Open source note",
            "Open in library",
            "Extract annotation images",
            "Create child note",
        ]);
    });

    it("no child note for a standalone file, nor where notes cannot be edited", () => {
        showCardMenu(app, card({ itemType: "attachment" }), event);
        expect(titles()).not.toContain("Create child note");
        state.canEditNotes = false;
        showCardMenu(app, card(), event);
        expect(titles()).not.toContain("Create child note");
    });

    it("a note: the note editor, Open in library, Delete (not in the trash)", () => {
        showCardMenu(app, card({ itemType: "note" }), event);
        expect(titles()).toEqual([
            "Open in Note Editor (Experimental)",
            "Open in library",
            "Delete note",
        ]);
        showCardMenu(app, card({ itemType: "note" }, "trash:1"), event);
        expect(titles()).toEqual([
            "Open in Note Editor (Experimental)",
            "Open in library",
        ]);
    });
});

describe("Open in library", () => {
    it("shows the item in the collection it is listed in", async () => {
        showCardMenu(app, card({}, "1:KITTLER1"), event);
        await click("Open in library");
        expect(state.revealed).toEqual([[app, 1, "KITTLER1", "ITEM0001", {}]]);
    });

    it("in the Trash, in Recently Read, in the library for Unfiled Items", async () => {
        for (const place of [
            "trash:1",
            "recent:1",
            "recent:all",
            "unfiled:1",
        ]) {
            showCardMenu(app, card({}, place), event);
            await click("Open in library");
        }
        expect(state.revealed.map((r) => [r[2], r[4]])).toEqual([
            [null, { trash: true }],
            [null, { recent: "library" }],
            [null, { recent: "all" }],
            [null, {}],
        ]);
    });

    it("a search's result: in the first of its collections", async () => {
        showCardMenu(
            app,
            card({}, "", {
                collections: ["Media", "Kittler"],
                firstCollectionKey: "MEDIA001",
            }),
            event,
        );
        await click("Open in library");
        expect(state.revealed[0]?.[2]).toBe("MEDIA001");
    });
});

describe("a collection's or library's menu", () => {
    it("none for Unfiled Items, the Trash, Recently Read", () => {
        showFolderMenu(
            folder({ kind: "place", key: undefined, place: "trash" }),
            event,
        );
        expect(state.menus).toEqual([]);
    });

    it("a collection: open in a tab (and its annotations), then the batch actions", () => {
        showFolderMenu(folder({}), event);
        expect(state.collectionMenus).toEqual([
            { data: { nodeType: "collection", libraryID: 1, key: "MEDIA001" } },
        ]);
        expect(titles()).toEqual([
            "Create source note for all child items",
            "Extract anno images for all child items",
        ]);
    });

    it("source notes for every item of the collection and the ones inside it, notes left out", async () => {
        state.listRows = [
            { libraryID: 1, key: "BOOK0001", itemType: "book" },
            { libraryID: 1, key: "NOTE0001", itemType: "note" },
            { libraryID: 1, key: "PDF00001", itemType: "attachment" },
        ];
        showFolderMenu(folder({}), event);
        await click("Create source note for all child items");
        expect(state.listed).toEqual([
            [
                {
                    libraryID: 1,
                    collectionKey: "MEDIA001",
                    subcollections: true,
                },
                { counts: false },
            ],
        ]);
        expect(state.batches).toEqual([
            {
                items: [
                    { libraryID: 1, itemKey: "BOOK0001" },
                    { libraryID: 1, itemKey: "PDF00001" },
                ],
            },
        ]);
    });

    it("a library: the whole library", async () => {
        showFolderMenu(
            folder({
                kind: "library",
                id: "lib:1",
                key: undefined,
                name: "My Library",
            }),
            event,
        );
        await click("Create source note for all child items");
        expect(state.listed[0]?.[0]).toEqual({
            libraryID: 1,
            collectionKey: null,
            subcollections: true,
        });
    });
});

describe("a card's drag", () => {
    function drag(r: EvoItemRow) {
        const data = new Map<string, string>();
        const ghost = {
            createDiv: () => ghost,
            createSpan: () => ghost,
            remove: () => undefined,
        };
        const doc = {
            win: { createDiv: () => ghost },
            body: { appendChild: () => undefined },
        };
        const dt = {
            setData: (type: string, value: string) => data.set(type, value),
            setDragImage: () => undefined,
            effectAllowed: "",
        };
        const target = {
            ownerDocument: doc,
            addEventListener: () => undefined,
        };
        startCardDrag({ dataTransfer: dt, target } as unknown as DragEvent, r);
        return data;
    }

    it("an item: its citation, its title as plain text", () => {
        const data = drag(row());
        expect(JSON.parse(data.get(ZOTFLOW_CITATION_MIME) ?? "null")).toEqual({
            type: "zotflow-citation",
            libraryID: 1,
            key: "ITEM0001",
        });
        expect(data.get("text/plain")).toBe("Gramophone, Film, Typewriter");
    });

    it("a standalone file as from the library: a PDF a link that opens it, an image its embed, a web link its title", () => {
        const data = drag(
            row({ itemType: "attachment", key: "PDF00001", title: "scan.pdf" }),
        );
        expect(data.has(ZOTFLOW_CITATION_MIME)).toBe(false);
        expect(data.get("text/plain")).toBe(
            "[scan.pdf](obsidian://zotflow?type=open-attachment&libraryID=1&key=PDF00001)",
        );
        const image = drag(
            row({
                libraryID: 77,
                itemType: "attachment",
                key: "IMG00001",
                title: "Fig",
                attachment: "image",
            }),
        );
        expect(image.get("text/plain")).toBe(
            "![Fig](zotero://select/groups/77/items/IMG00001)",
        );
        const link = drag(
            row({
                itemType: "attachment",
                key: "URL00001",
                title: "Publisher page",
                attachment: null,
            }),
        );
        expect(link.get("text/plain")).toBe("Publisher page");
    });
});
