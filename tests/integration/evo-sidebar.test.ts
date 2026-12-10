/**
 * ZotFlow Evo (beta.42): what the worker gives the sidebar's library tree —
 * the counts that decide which rows open (`sidebarCounts()`), Unfiled
 * Items, rows without annotation counts, rows for search hits — and its
 * search (`TreeViewService.searchTree()`).
 */
import { beforeEach, describe, expect, test } from "vitest";

import { EvoLibraryService } from "worker/services/evo-library";
import { TreeViewService } from "worker/services/tree-view";
import { SearchMatcher } from "worker/services/search-matcher";
import { DisplayTitleService } from "worker/services/display-title";
import { db, seedCollection, seedItem } from "../fakes/db";
import { createServiceHarness, USER_ID } from "../fakes/services";

import type { AnyIDBZoteroItem } from "types/db-schema";
import type { ServiceHarness } from "../fakes/services";

const GROUP = 77;

type Seed = Partial<AnyIDBZoteroItem> & { libraryID: number; key: string };

/** An item; `data` goes into its Zotero data (raw). */
async function item(seed: Seed, data: Record<string, unknown> = {}) {
    const itemType = seed.itemType ?? "journalArticle";
    const title = seed.title ?? `Item ${seed.key}`;
    await seedItem({
        ...seed,
        itemType,
        title,
        raw: {
            key: seed.key,
            version: 1,
            library: {
                type: seed.libraryID === USER_ID ? "user" : "group",
                id: seed.libraryID,
                name: "L",
            },
            data: {
                key: seed.key,
                version: 1,
                itemType,
                title,
                tags: [],
                relations: {},
                collections: seed.collections ?? [],
                ...(seed.parentItem ? { parentItem: seed.parentItem } : {}),
                ...data,
            },
        } as unknown as AnyIDBZoteroItem["raw"],
    } as Seed);
}

let h: ServiceHarness;
let service: EvoLibraryService;

beforeEach(async () => {
    h = await createServiceHarness({
        libraries: [
            { id: USER_ID, name: "Mine" },
            { id: GROUP, name: "Team" },
        ],
    });
    service = new EvoLibraryService(h.settings, h.library);
    await seedCollection({
        libraryID: USER_ID,
        key: "MEDIA001",
        name: "Media",
    });
    await seedCollection({
        libraryID: USER_ID,
        key: "KITTLER1",
        name: "Kittler",
        parentCollection: "MEDIA001",
    });
    await seedCollection({
        libraryID: USER_ID,
        key: "BINNED01",
        name: "Old",
        trashed: 1,
    });
    await seedCollection({ libraryID: GROUP, key: "SHARED01", name: "Shared" });

    // In two collections; in one; in none; only in a trashed collection.
    await item({
        libraryID: USER_ID,
        key: "BOTH0001",
        title: "Gramophone, Film, Typewriter",
        collections: ["MEDIA001", "KITTLER1"],
    });
    await item({
        libraryID: USER_ID,
        key: "ONE00001",
        title: "Discourse Networks",
        collections: ["KITTLER1"],
    });
    await item({ libraryID: USER_ID, key: "LOOSE001", title: "Loose Leaf" });
    await item({
        libraryID: USER_ID,
        key: "BINONLY1",
        title: "Filed In Trash",
        collections: ["BINNED01"],
    });
    // In the trash (still in its collection), and a child of a filed item.
    await item({
        libraryID: USER_ID,
        key: "TRASHED1",
        title: "Thrown Away",
        collections: ["MEDIA001"],
        trashed: 1,
    });
    await item(
        {
            libraryID: USER_ID,
            key: "PDF00001",
            itemType: "attachment",
            parentItem: "BOTH0001",
            title: "kittler-scan.pdf",
        },
        { contentType: "application/pdf", linkMode: "imported_file" },
    );
    await item({
        libraryID: GROUP,
        key: "GROUP001",
        title: "Group Paper",
        collections: ["SHARED01"],
    });
    await item({
        libraryID: GROUP,
        key: "GNOTE001",
        itemType: "note",
        title: "A group note",
    });
});

describe("sidebarCounts", () => {
    test("top-level items per collection, unfiled and trashed, from the indexes", async () => {
        const counts = await service.sidebarCounts();
        expect(counts).toEqual({
            // Its own items only; the one in the trash is not counted.
            "1:MEDIA001": 1,
            "1:KITTLER1": 2,
            // Its collection is in the trash: filed all the same.
            "1:BINNED01": 1,
            "unfiled:1": 1,
            "trash:1": 1,
            "77:SHARED01": 1,
            "unfiled:77": 1,
            "trash:77": 0,
        });
    });

    test("a library whose notes cannot be read does not count its notes", async () => {
        h = await createServiceHarness({
            libraries: [
                { id: USER_ID, name: "Mine" },
                { id: GROUP, name: "Team" },
            ],
            access: {
                user: { library: true, files: true, notes: false, write: true },
                groups: { all: { library: true, write: true } },
            },
        });
        await item({
            libraryID: USER_ID,
            key: "UNOTE001",
            itemType: "note",
            title: "My note",
        });
        await item({ libraryID: USER_ID, key: "UPAPER01", title: "A paper" });
        service = new EvoLibraryService(h.settings, h.library);
        const counts = await service.sidebarCounts();
        expect(counts["unfiled:1"]).toBe(1);
    });
});

describe("what the sidebar lists", () => {
    test("Unfiled Items: in no collection of the library (one in the trash counts as filed)", async () => {
        const rows = await service.listItems({
            libraryID: USER_ID,
            collectionKey: null,
            subcollections: false,
            unfiled: true,
        });
        expect(rows.map((r) => r.key)).toEqual(["LOOSE001"]);
    });

    test("a collection the library no longer has does not file an item (as the count has it)", async () => {
        await item({
            libraryID: USER_ID,
            key: "STALE001",
            title: "Stale",
            collections: ["GONE0001"],
        });
        const rows = await service.listItems({
            libraryID: USER_ID,
            collectionKey: null,
            subcollections: false,
            unfiled: true,
        });
        expect(rows.map((r) => r.key).sort()).toEqual(["LOOSE001", "STALE001"]);
        expect((await service.sidebarCounts())["unfiled:1"]).toBe(2);
    });

    test("rows carry their collections; `counts: false` leaves annotations uncounted", async () => {
        await item({
            libraryID: USER_ID,
            key: "ANNO0001",
            itemType: "annotation",
            parentItem: "PDF00001",
        });
        const scope = {
            libraryID: USER_ID,
            collectionKey: "MEDIA001",
            subcollections: false,
        };
        const counted = await service.listItems(scope);
        expect(counted.find((r) => r.key === "BOTH0001")).toMatchObject({
            annotationCount: 1,
            attachment: "pdf",
            collections: ["MEDIA001", "KITTLER1"],
        });
        const light = await service.listItems(scope, { counts: false });
        expect(light.find((r) => r.key === "BOTH0001")).toMatchObject({
            annotationCount: 0,
            attachment: "pdf",
        });
    });

    test("rowsFor: in the order asked; trashed, child and missing items left out", async () => {
        const rows = await service.rowsFor([
            { libraryID: GROUP, key: "GROUP001" },
            { libraryID: USER_ID, key: "TRASHED1" },
            { libraryID: USER_ID, key: "PDF00001" },
            { libraryID: USER_ID, key: "NOSUCH01" },
            { libraryID: USER_ID, key: "LOOSE001" },
        ]);
        expect(rows.map((r) => `${r.libraryID}:${r.key}`)).toEqual([
            "77:GROUP001",
            "1:LOOSE001",
        ]);
    });

    test("rowsFor does not count annotations (a search's cards do not show them)", async () => {
        await item({
            libraryID: USER_ID,
            key: "ANNO0001",
            itemType: "annotation",
            parentItem: "PDF00001",
        });
        const [row] = await service.rowsFor([
            { libraryID: USER_ID, key: "BOTH0001" },
        ]);
        expect(row).toMatchObject({
            key: "BOTH0001",
            annotationCount: 0,
            attachment: "pdf",
        });
    });
});

describe("the sidebar's search", () => {
    function tree(displayTitle = h.displayTitle) {
        return new TreeViewService(
            h.settings,
            h.host,
            h.library,
            new SearchMatcher(),
            displayTitle,
            service,
        );
    }

    test("finds top-level items in every library, best first", async () => {
        const { rows, freeTokens } = await tree().searchTree("paper");
        expect(rows.map((r) => r.key)).toEqual(["GROUP001"]);
        expect(freeTokens).toEqual(["paper"]);
        const both = await tree().searchTree("discourse");
        expect(both.rows.map((r) => r.key)).toEqual(["ONE00001"]);
    });

    test("an attachment that matches finds its parent item, once", async () => {
        const { rows } = await tree().searchTree("kittler-scan");
        expect(rows.map((r) => r.key)).toEqual(["BOTH0001"]);
        expect(rows[0]?.collections).toEqual(["MEDIA001", "KITTLER1"]);
    });

    test("items in the trash are not found, nor do attachments in the trash find their parent", async () => {
        await item(
            {
                libraryID: USER_ID,
                key: "BINPDF01",
                itemType: "attachment",
                parentItem: "LOOSE001",
                title: "binned-scan.pdf",
                trashed: 1,
            },
            { contentType: "application/pdf", linkMode: "imported_file" },
        );
        expect((await tree().searchTree("thrown")).rows).toEqual([]);
        expect((await tree().searchTree("binned-scan")).rows).toEqual([]);
    });

    test("an item whose own note matches too is listed once", async () => {
        await item({
            libraryID: USER_ID,
            key: "NOTE0001",
            itemType: "note",
            parentItem: "ONE00001",
            title: "Discourse, again",
        });
        const { rows } = await tree().searchTree("discourse");
        expect(rows.map((r) => r.key)).toEqual(["ONE00001"]);
    });

    test("the collection filter matches by name", async () => {
        const { rows } = await tree().searchTree("collection:Kittler");
        expect(rows.map((r) => r.key).sort()).toEqual(["BOTH0001", "ONE00001"]);
    });

    test("an empty query finds nothing", async () => {
        expect((await tree().searchTree("   ")).rows).toEqual([]);
    });

    test("the display title is searched too; the rows keep the Zotero title", async () => {
        const settings = {
            ...h.settings,
            itemDisplayTitleTemplate: "Shelf-{{ item.title }}",
        };
        const names = new DisplayTitleService(settings, h.host);
        const { rows } = await tree(names).searchTree("shelf-loose");
        expect(rows.map((r) => r.title)).toEqual(["Loose Leaf"]);
    });

    test("the index is kept until refreshTree(): a new item is found after it", async () => {
        const view = tree();
        expect((await view.searchTree("newcomer")).rows).toEqual([]);
        await item({ libraryID: USER_ID, key: "NEW00001", title: "Newcomer" });
        expect((await view.searchTree("newcomer")).rows).toEqual([]);
        view.refreshTree();
        expect(
            (await view.searchTree("newcomer")).rows.map((r) => r.key),
        ).toEqual(["NEW00001"]);
    });
});

// The database the harness opened is the real schema (fake-indexeddb).
test("the seeded items are where the tests expect them", async () => {
    expect(await db.items.count()).toBe(8);
});
