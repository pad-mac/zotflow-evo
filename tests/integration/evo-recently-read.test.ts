/**
 * ZotFlow Evo (beta.38): Zotero's Recently Read in the library browser —
 * `utils/evo-recently-read.ts` and `EvoLibraryService.listItems` with a
 * `recent` scope.
 */
import { beforeEach, describe, expect, test } from "vitest";

import { EvoLibraryService } from "worker/services/evo-library";
import {
    RECENT_WINDOW_MS,
    lastReadOf,
    readCutoff,
    recentItems,
} from "utils/evo-recently-read";
import { RECENT_SORT, sortRows, viewColumns } from "utils/evo-library-model";
import { seedItem } from "../fakes/db";
import { createServiceHarness, USER_ID } from "../fakes/services";

import type { AnyIDBZoteroItem } from "types/db-schema";

const GROUP = 77;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-08T12:00:00.000Z");

describe("lastReadOf", () => {
    test("Zotero's lastRead is in seconds; an open here in ISO; the later counts", () => {
        expect(lastReadOf({ raw: { data: { lastRead: 1_700_000_000 } } })).toBe(1_700_000_000_000);
        expect(lastReadOf({ lastAccessedAt: "2026-12-08T12:00:00.000Z" })).toBe(NOW);
        expect(
            lastReadOf({
                lastAccessedAt: "2026-12-08T12:00:00.000Z",
                raw: { data: { lastRead: 1_700_000_000 } },
            }),
        ).toBe(NOW);
        expect(
            lastReadOf({
                lastAccessedAt: "2020-01-01T00:00:00.000Z",
                raw: { data: { lastRead: NOW / 1000 } },
            }),
        ).toBe(NOW);
    });

    test("never read, or nonsense: 0", () => {
        expect(lastReadOf({})).toBe(0);
        expect(lastReadOf({ lastAccessedAt: "", raw: { data: { lastRead: "x" } } })).toBe(0);
        expect(lastReadOf({ raw: { data: { lastRead: -5 } } })).toBe(0);
    });
});

describe("the two-week window", () => {
    const e = (topKey: string, at: number, libraryID = 1) => ({ libraryID, topKey, at });

    test("two weeks before the latest read; none read: null", () => {
        expect(readCutoff([e("A", NOW), e("B", NOW - 30 * DAY)])).toBe(NOW - RECENT_WINDOW_MS);
        expect(readCutoff([])).toBeNull();
    });

    test("items read since the cutoff, each with its latest read", () => {
        const got = recentItems(
            [e("A", NOW - 2 * DAY), e("A", NOW - DAY), e("A", NOW - 3 * DAY), e("B", NOW - 15 * DAY), e("C", NOW - 14 * DAY)],
            NOW - 14 * DAY,
        );
        expect([...got.keys()].sort()).toEqual(["1:A", "1:C"]);
        expect(got.get("1:A")?.at).toBe(NOW - DAY);
    });

    test("the same key in two libraries is two items", () => {
        expect(recentItems([e("A", NOW, 1), e("A", NOW, 2)], 0).size).toBe(2);
    });
});

describe("the columns and order of the list", () => {
    test("Last read after the title, and Library for every library's list", () => {
        expect(viewColumns(["title", "creator"], "library")).toEqual(["title", "lastRead", "creator"]);
        expect(viewColumns(["title", "creator"], "all")).toEqual(["title", "lastRead", "library", "creator"]);
        expect(viewColumns(["title", "creator"], undefined)).toEqual(["title", "creator"]);
        // Kept where the user put them.
        expect(viewColumns(["title", "creator", "library"], "all")).toEqual(["title", "lastRead", "creator", "library"]);
    });

    test("newest read first", () => {
        const row = (key: string, lastRead: number) => ({ key, title: key, lastRead }) as never;
        expect(sortRows([row("old", 1), row("new", 3), row("mid", 2)], RECENT_SORT).map((r) => r.key)).toEqual([
            "new",
            "mid",
            "old",
        ]);
    });
});

describe("listItems with a Recently Read scope", () => {
    let service: EvoLibraryService;

    async function item(libraryID: number, key: string, over: Partial<AnyIDBZoteroItem> = {}) {
        await seedItem({ libraryID, key, itemType: "book", title: `Book ${key}`, ...over } as never);
    }
    async function read(libraryID: number, key: string, parentItem: string, at: number | null, over: Partial<AnyIDBZoteroItem> = {}) {
        await seedItem({
            libraryID,
            key,
            itemType: "attachment",
            parentItem,
            title: `${key}.pdf`,
            ...(at !== null ? { lastAccessedAt: new Date(at).toISOString() } : {}),
            raw: {
                key,
                version: 1,
                library: { type: libraryID === USER_ID ? "user" : "group", id: libraryID, name: "L" },
                data: { key, version: 1, itemType: "attachment", parentItem, contentType: "application/pdf", linkMode: "imported_file" },
            },
            ...over,
        } as never);
    }
    const keys = (rows: { key: string }[]) => rows.map((r) => r.key).sort();

    beforeEach(async () => {
        const h = await createServiceHarness({ libraries: [{ id: USER_ID, name: "Mine" }, { id: GROUP, name: "Team" }] });
        service = new EvoLibraryService(h.settings, h.library);
        await item(USER_ID, "BOOKNEW1");
        await read(USER_ID, "PDFNEW01", "BOOKNEW1", NOW - DAY);
        await item(USER_ID, "BOOKOLD1");
        await read(USER_ID, "PDFOLD01", "BOOKOLD1", NOW - 20 * DAY);
        await item(USER_ID, "BOOKNONE");
        await read(USER_ID, "PDFNONE1", "BOOKNONE", null);
        // A standalone PDF is listed as itself.
        await read(USER_ID, "LONEPDF1", "", NOW - 3 * DAY);
        // Read in Zotero only (synced lastRead).
        await item(USER_ID, "BOOKZOT1");
        await read(USER_ID, "PDFZOT01", "BOOKZOT1", null, {
            raw: {
                key: "PDFZOT01",
                version: 1,
                library: { type: "user", id: USER_ID, name: "L" },
                data: { key: "PDFZOT01", version: 1, itemType: "attachment", parentItem: "BOOKZOT1", lastRead: (NOW - 2 * DAY) / 1000 },
            },
        } as never);
        // In the trash: the parent, or the attachment.
        await item(USER_ID, "BOOKTRSH", { trashed: 1 });
        await read(USER_ID, "PDFTRSH1", "BOOKTRSH", NOW - DAY);
        await item(USER_ID, "BOOKPDFT");
        await read(USER_ID, "PDFTRSH2", "BOOKPDFT", NOW - DAY, { trashed: 1 });
        // The group was last read long ago.
        await item(GROUP, "GROUPBK1");
        await read(GROUP, "GROUPPDF", "GROUPBK1", NOW - 40 * DAY);
    });

    test("a library's: read within two weeks of its latest read, under their parent", async () => {
        const rows = await service.listItems({ libraryID: USER_ID, collectionKey: null, subcollections: false, recent: "library" });
        expect(keys(rows)).toEqual(["BOOKNEW1", "BOOKZOT1", "LONEPDF1"]);
        expect(rows.find((r) => r.key === "BOOKNEW1")).toMatchObject({ lastRead: NOW - DAY, libraryName: "My Library" });
        expect(rows.find((r) => r.key === "BOOKZOT1")?.lastRead).toBe(NOW - 2 * DAY);
    });

    test("each library has its own window", async () => {
        const rows = await service.listItems({ libraryID: GROUP, collectionKey: null, subcollections: false, recent: "library" });
        expect(rows.map((r) => [r.key, r.libraryName])).toEqual([["GROUPBK1", "Team"]]);
    });

    test("every library's: one window, from the latest read of all", async () => {
        const rows = await service.listItems({ libraryID: 0, collectionKey: null, subcollections: false, recent: "all" });
        expect(keys(rows)).toEqual(["BOOKNEW1", "BOOKZOT1", "LONEPDF1"]);
        await read(GROUP, "GROUPPD2", "GROUPBK1", NOW - 2 * DAY);
        // The window is kept for the session, as in Zotero; a new read comes in.
        const again = await service.listItems({ libraryID: 0, collectionKey: null, subcollections: false, recent: "all" });
        expect(keys(again)).toEqual(["BOOKNEW1", "BOOKZOT1", "GROUPBK1", "LONEPDF1"]);
        expect(again.find((r) => r.key === "GROUPBK1")?.libraryName).toBe("Team");
    });

    test("every library's window is not a library's", async () => {
        await service.listItems({ libraryID: GROUP, collectionKey: null, subcollections: false, recent: "all" });
        const rows = await service.listItems({ libraryID: GROUP, collectionKey: null, subcollections: false, recent: "library" });
        expect(keys(rows)).toEqual(["GROUPBK1"]);
    });

    test("the window is kept: a later read does not push the earlier ones out", async () => {
        const scope = { libraryID: USER_ID, collectionKey: null, subcollections: false, recent: "library" as const };
        await service.listItems(scope);
        await read(USER_ID, "PDFNEW02", "BOOKNONE", NOW + 30 * DAY);
        expect(keys(await service.listItems(scope))).toEqual(["BOOKNEW1", "BOOKNONE", "BOOKZOT1", "LONEPDF1"]);
    });

    test("nothing read: empty, and no window kept", async () => {
        const h = await createServiceHarness({ libraries: [{ id: USER_ID, name: "Mine" }] });
        const fresh = new EvoLibraryService(h.settings, h.library);
        await item(USER_ID, "BOOKA001");
        await read(USER_ID, "PDFA0001", "BOOKA001", null);
        const scope = { libraryID: USER_ID, collectionKey: null, subcollections: false, recent: "library" as const };
        expect(await fresh.listItems(scope)).toEqual([]);
        await read(USER_ID, "PDFA0002", "BOOKA001", NOW);
        expect(keys(await fresh.listItems(scope))).toEqual(["BOOKA001"]);
    });

    test("every row of an ordinary list knows when it was last read", async () => {
        const rows = await service.listItems({ libraryID: USER_ID, collectionKey: null, subcollections: false });
        expect(rows.find((r) => r.key === "BOOKOLD1")?.lastRead).toBe(NOW - 20 * DAY);
        expect(rows.find((r) => r.key === "BOOKNONE")?.lastRead).toBe(0);
    });
});
