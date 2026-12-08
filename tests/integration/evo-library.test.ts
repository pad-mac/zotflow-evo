/**
 * ZotFlow Evo: `worker/services/evo-library.ts` — what the library browser,
 * the collection tabs and the annotation browser read from the database.
 */
import { beforeEach, describe, expect, test } from "vitest";

import { EvoLibraryService } from "worker/services/evo-library";
import { db, seedCollection, seedItem } from "../fakes/db";
import { createServiceHarness, USER_ID } from "../fakes/services";

import type { AnyIDBZoteroItem } from "types/db-schema";
import type { ServiceHarness } from "../fakes/services";

const GROUP = 77;

function raw(key: string, data: Record<string, unknown>, libraryID = USER_ID) {
    return {
        key,
        version: 1,
        library: { type: libraryID === USER_ID ? "user" : "group", id: libraryID, name: "L" },
        meta: { createdByUser: { id: USER_ID } },
        data: { key, version: 1, tags: [], relations: {}, collections: [], ...data },
    } as unknown as AnyIDBZoteroItem["raw"];
}

async function book(key: string, over: Partial<AnyIDBZoteroItem> = {}, data: Record<string, unknown> = {}) {
    await seedItem({
        libraryID: USER_ID,
        key,
        itemType: "book",
        title: `Book ${key}`,
        raw: raw(key, {
            itemType: "book",
            title: `Book ${key}`,
            creators: [
                { creatorType: "editor", firstName: "Ed", lastName: "Itor" },
                { creatorType: "author", firstName: "Henning", lastName: "Schmidgen" },
                { creatorType: "author", firstName: "Bernhard", lastName: "Siegert" },
                { creatorType: "author", firstName: "Ana", lastName: "Ofak" },
            ],
            date: "2005-03-01",
            ...data,
        }),
        ...over,
    } as Partial<AnyIDBZoteroItem> & { libraryID: number; key: string });
}

async function attachment(key: string, parentItem: string, contentType: string, linkMode = "imported_file") {
    await seedItem({
        libraryID: USER_ID,
        key,
        itemType: "attachment",
        parentItem,
        title: `${key}.file`,
        raw: raw(key, { itemType: "attachment", parentItem, contentType, linkMode, title: `${key}.file` }),
    } as Partial<AnyIDBZoteroItem> & { libraryID: number; key: string });
}

async function annotation(key: string, parentItem: string, data: Record<string, unknown>) {
    await seedItem({
        libraryID: USER_ID,
        key,
        itemType: "annotation",
        parentItem,
        title: "",
        raw: raw(key, {
            itemType: "annotation",
            parentItem,
            annotationType: "highlight",
            annotationText: `text ${key}`,
            annotationComment: "",
            annotationColor: "#ffd400",
            annotationPageLabel: "1",
            annotationSortIndex: "00000|000000|00000",
            annotationPosition: JSON.stringify({ pageIndex: 0, rects: [] }),
            ...data,
        }),
    } as Partial<AnyIDBZoteroItem> & { libraryID: number; key: string });
}

let h: ServiceHarness;
let service: EvoLibraryService;

beforeEach(async () => {
    h = await createServiceHarness({ libraries: [{ id: USER_ID, name: "Mine" }, { id: GROUP, name: "Team" }] });
    service = new EvoLibraryService(h.settings, h.library);
    await seedCollection({ libraryID: USER_ID, key: "TOP00001", name: "Media" });
    await seedCollection({ libraryID: USER_ID, key: "SUB00001", name: "Kittler", parentCollection: "TOP00001" });
    await seedCollection({ libraryID: USER_ID, key: "DEEP0001", name: "Grammophon", parentCollection: "SUB00001" });
    await seedCollection({ libraryID: USER_ID, key: "ALPHA001", name: "Archive" });
    await seedCollection({ libraryID: GROUP, key: "GRP00001", name: "Shared" });
});

describe("EvoLibraryService", () => {
    test("collections nested under their libraries, sorted by name", async () => {
        const tree = await service.getCollectionTree();
        expect(tree.map((l) => [l.libraryID, l.name])).toEqual([
            [USER_ID, "My Library"],
            [GROUP, "Team"],
        ]);
        const mine = tree[0]!.collections;
        expect(mine.map((c) => c.name)).toEqual(["Archive", "Media"]);
        expect(mine[1]!.children[0]!.name).toBe("Kittler");
        expect(mine[1]!.children[0]!.children[0]!.name).toBe("Grammophon");
    });

    test("rows: top-level items only, with creators, year, attachment and annotation counts", async () => {
        await book("BOOK0001", { collections: ["TOP00001"] });
        await attachment("PDF00001", "BOOK0001", "application/pdf");
        await attachment("LINK0001", "BOOK0001", "text/html", "linked_url");
        await annotation("ANN00001", "PDF00001", {});
        await annotation("ANN00002", "PDF00001", {});
        await book("BOOK0002", { collections: ["DEEP0001"] }, { creators: [{ creatorType: "author", name: "ACME" }], date: "" });
        await book("TRASHED1", { collections: ["TOP00001"], trashed: 1 });

        const all = await service.listItems({ libraryID: USER_ID, collectionKey: null, subcollections: false });
        expect(all.map((r) => r.key).sort()).toEqual(["BOOK0001", "BOOK0002"]);
        const b1 = all.find((r) => r.key === "BOOK0001")!;
        expect(b1).toMatchObject({
            creator: "Schmidgen et al.",
            firstCreator: "Henning Schmidgen",
            year: "2005",
            attachment: "pdf",
            attachmentCount: 2,
            annotationCount: 2,
        });

        const top = await service.listItems({ libraryID: USER_ID, collectionKey: "TOP00001", subcollections: false });
        expect(top.map((r) => r.key)).toEqual(["BOOK0001"]);
        const deep = await service.listItems({ libraryID: USER_ID, collectionKey: "TOP00001", subcollections: true });
        expect(deep.map((r) => r.key).sort()).toEqual(["BOOK0001", "BOOK0002"]);
        expect(deep.find((r) => r.key === "BOOK0002")).toMatchObject({ creator: "ACME", year: "", attachment: null });
    });

    test("details: first two authors, year, publication, abstract, and the primary file's annotations", async () => {
        await book("BOOK0001", {}, { abstractNote: "About nerves.", publisher: "Suhrkamp" });
        await attachment("EPUB0001", "BOOK0001", "application/epub+zip");
        await attachment("PDF00001", "BOOK0001", "application/pdf");
        await annotation("ANN00001", "PDF00001", { annotationComment: "a comment" });
        await annotation("ANN00002", "EPUB0001", {});

        const d = (await service.itemDetails(USER_ID, "BOOK0001"))!;
        expect(d.authors).toEqual(["Henning Schmidgen", "Bernhard Siegert"]);
        expect(d.moreAuthors).toBe(true);
        expect(d.year).toBe("2005");
        expect(d.abstract).toBe("About nerves.");
        expect(d.primaryKey).toBe("PDF00001");
        expect(d.annotations.map((a) => [a.id, a.attachmentKey, a.comment])).toEqual([["ANN00001", "PDF00001", "a comment"]]);
        expect(d.attachments.map((a) => [a.key, a.kind]).sort()).toEqual([
            ["EPUB0001", "epub"],
            ["PDF00001", "pdf"],
        ]);
    });

    test("details: two PDFs and no primary show the annotations of both", async () => {
        await book("BOOK0001");
        await attachment("PDF00001", "BOOK0001", "application/pdf");
        await attachment("PDF00002", "BOOK0001", "application/pdf");
        await annotation("ANN00001", "PDF00001", {});
        await annotation("ANN00002", "PDF00002", {});
        const d = (await service.itemDetails(USER_ID, "BOOK0001"))!;
        expect(d.primaryKey).toBeNull();
        expect(d.annotations.map((a) => a.id).sort()).toEqual(["ANN00001", "ANN00002"]);
    });

    test("publication: the field standing in for it in other item types", async () => {
        await seedItem({
            libraryID: USER_ID,
            key: "BLOG0001",
            itemType: "blogPost",
            title: "A post",
            raw: raw("BLOG0001", { itemType: "blogPost", title: "A post", blogTitle: "The Blog", creators: [] }),
        } as Partial<AnyIDBZoteroItem> & { libraryID: number; key: string });
        expect((await service.itemDetails(USER_ID, "BLOG0001"))!.publication).toBe("The Blog");
        const [row] = await service.listItems({ libraryID: USER_ID, collectionKey: null, subcollections: false });
        expect(row!.publication).toBe("The Blog");
    });

    test("the note strip's head: all main creators, year, title", async () => {
        await book("BOOK0001");
        expect(await service.itemBanner(USER_ID, "BOOK0001")).toEqual({
            authors: "Henning Schmidgen, Bernhard Siegert, Ana Ofak",
            authorList: ["Henning Schmidgen", "Bernhard Siegert", "Ana Ofak"],
            year: "2005",
            title: "Book BOOK0001",
        });
        expect(await service.itemBanner(USER_ID, "MISSING1")).toBeNull();
    });

    test("a collection's annotations, with the items they are from", async () => {
        await book("BOOK0001", { collections: ["TOP00001"] }, { shortTitle: "B1" });
        await attachment("PDF00001", "BOOK0001", "application/pdf");
        await annotation("ANN00001", "PDF00001", { annotationColor: "#ff6666", tags: [{ tag: "method" }] });
        await book("BOOK0002", { collections: ["SUB00001"] });
        await attachment("PDF00002", "BOOK0002", "application/pdf");
        await annotation("ANN00002", "PDF00002", {});
        await book("BOOK0003", { collections: ["TOP00001"] });

        const shallow = await service.collectionAnnotations({ libraryID: USER_ID, collectionKey: "TOP00001", subcollections: false });
        expect(shallow.name).toBe("Media");
        expect(shallow.annotations.map((a) => [a.id, a.itemKey, a.attachmentKey, a.color, a.tags])).toEqual([
            ["ANN00001", "BOOK0001", "PDF00001", "#ff6666", ["method"]],
        ]);
        expect(shallow.items).toEqual([
            { key: "BOOK0001", title: "Book BOOK0001", shortTitle: "B1", creator: "Schmidgen et al.", year: "2005", dateAdded: "2026-01-01T00:00:00.000Z" },
        ]);
        const deep = await service.collectionAnnotations({ libraryID: USER_ID, collectionKey: "TOP00001", subcollections: true });
        expect(deep.annotations.map((a) => a.id).sort()).toEqual(["ANN00001", "ANN00002"]);
    });
});

describe("ZotFlow Evo (beta.40): who made an annotation, in group libraries", () => {
    async function inGroup(key: string, itemType: string, parentItem: string | undefined, data: Record<string, unknown>, meta: Record<string, unknown>) {
        const r = raw(key, { itemType, ...(parentItem ? { parentItem } : {}), ...data }, GROUP);
        (r as unknown as { meta: Record<string, unknown> }).meta = meta;
        await seedItem({
            libraryID: GROUP,
            key,
            itemType,
            ...(parentItem ? { parentItem } : {}),
            title: itemType === "book" ? "Group book" : "",
            collections: itemType === "book" ? ["GRP00001"] : [],
            raw: r,
        } as Partial<AnyIDBZoteroItem> & { libraryID: number; key: string });
    }
    const highlight = (extra: Record<string, unknown> = {}) => ({
        annotationType: "highlight",
        annotationText: "marked",
        annotationComment: "",
        annotationColor: "#ffd400",
        annotationPageLabel: "1",
        annotationSortIndex: "00000|000000|00000",
        annotationPosition: JSON.stringify({ pageIndex: 0, rects: [] }),
        annotationAuthorName: "",
        ...extra,
    });

    test("the item pane and the annotation browser get the creator's name, or a stored one", async () => {
        await inGroup("GBOOK001", "book", undefined, { title: "Group book", collections: ["GRP00001"] }, {});
        await inGroup("GPDF0001", "attachment", "GBOOK001", { contentType: "application/pdf", linkMode: "imported_file", title: "f" }, {});
        await inGroup("GANN0001", "annotation", "GPDF0001", highlight(), { createdByUser: { id: 5, username: "rschell", name: "Ralf" } });
        // Stored with the annotation (made in ZotFlow before beta.40).
        await inGroup("GANN0002", "annotation", "GPDF0001", highlight({ annotationAuthorName: "m.weber" }), { createdByUser: { id: 6, username: "mw" } });

        const d = (await service.itemDetails(GROUP, "GBOOK001"))!;
        expect(Object.fromEntries(d.annotations.map((a) => [a.id, a.author]))).toEqual({ GANN0001: "rschell", GANN0002: "m.weber" });

        const browser = await service.collectionAnnotations({ libraryID: GROUP, collectionKey: "GRP00001", subcollections: false });
        expect(Object.fromEntries(browser.annotations.map((a) => [a.id, a.author]))).toEqual({ GANN0001: "rschell", GANN0002: "m.weber" });
    });

    test("in My Library no name, not even one stored (imported from a PDF)", async () => {
        await book("BOOK0001", { collections: ["TOP00001"] });
        await attachment("PDF00001", "BOOK0001", "application/pdf");
        await annotation("ANN00001", "PDF00001", { annotationAuthorName: "Acrobat User" });

        const d = (await service.itemDetails(USER_ID, "BOOK0001"))!;
        expect(d.annotations.map((a) => a.author)).toEqual([""]);
        const browser = await service.collectionAnnotations({ libraryID: USER_ID, collectionKey: "TOP00001", subcollections: false });
        expect(browser.annotations.map((a) => a.author)).toEqual([""]);
    });
});

describe("ZotFlow Evo: the images the image tab steps through", () => {
    async function image(key: string, title: string, parentItem?: string, trashed = 0) {
        await seedItem({
            libraryID: USER_ID,
            key,
            itemType: "attachment",
            ...(parentItem ? { parentItem } : {}),
            title,
            trashed,
            raw: raw(key, { itemType: "attachment", ...(parentItem ? { parentItem } : {}), contentType: "image/png", linkMode: "imported_file", title }),
        } as Partial<AnyIDBZoteroItem> & { libraryID: number; key: string });
    }

    test("in the list's order: a standalone image itself, an item its images by title; no trash, no other files", async () => {
        await book("BOOK0001");
        // Keys in the other order than titles: the titles decide.
        await image("IMGB0002", "A figure", "BOOK0001");
        await image("IMGA0001", "b figure", "BOOK0001");
        await image("IMGT0001", "trashed figure", "BOOK0001", 1);
        await attachment("PDF00001", "BOOK0001", "application/pdf");
        await image("SOLO0001", "Solo");
        await book("BOOK0002");
        await attachment("PDF00002", "BOOK0002", "application/pdf");
        await image("GONE0001", "Trashed solo", undefined, 1);

        const seq = await service.imageSequence(USER_ID, ["SOLO0001", "BOOK0002", "GONE0001", "BOOK0001", "MISSING1"]);
        expect(seq).toEqual([
            { key: "SOLO0001", title: "Solo" },
            { key: "IMGB0002", title: "A figure" },
            { key: "IMGA0001", title: "b figure" },
        ]);
        // Another order of the list, another order of the images.
        expect((await service.imageSequence(USER_ID, ["BOOK0001", "SOLO0001"])).map((s) => s.key)).toEqual([
            "IMGB0002",
            "IMGA0001",
            "SOLO0001",
        ]);
        // A child image asked for alone is itself (opened from a note).
        expect(await service.imageSequence(USER_ID, ["IMGA0001"])).toEqual([{ key: "IMGA0001", title: "b figure" }]);
    });

    test("an image attachment is an image in the table's column", async () => {
        await image("SOLO0001", "Solo");
        const rows = await service.listItems({ libraryID: USER_ID, collectionKey: null } as never);
        expect(rows.find((r) => r.key === "SOLO0001")?.attachment).toBe("image");
    });
});

describe("EvoLibraryService edits", () => {
    test("add to and remove from a collection: top-level items only, each once", async () => {
        await book("BOOK0001", { collections: ["TOP00001"] }, { collections: ["TOP00001"] });
        await book("BOOK0002");
        await attachment("PDF00001", "BOOK0001", "application/pdf");

        const added = await service.addToCollection(USER_ID, ["BOOK0001", "BOOK0002", "PDF00001", "MISSING1"], "ALPHA001");
        expect(added).toEqual({ changed: 2, skipped: 2 });
        const b1 = (await db.items.get([USER_ID, "BOOK0001"]))!;
        expect(b1.collections.sort()).toEqual(["ALPHA001", "TOP00001"]);
        expect(b1.synced).toBe(0);
        expect((b1.raw.data as { collections: string[] }).collections.sort()).toEqual(["ALPHA001", "TOP00001"]);
        expect(await service.addToCollection(USER_ID, ["BOOK0001"], "ALPHA001")).toEqual({ changed: 0, skipped: 1 });

        const listed = await service.listItems({ libraryID: USER_ID, collectionKey: "ALPHA001", subcollections: false });
        expect(listed.map((r) => r.key).sort()).toEqual(["BOOK0001", "BOOK0002"]);

        expect(await service.removeFromCollection(USER_ID, ["BOOK0001", "BOOK0002"], "TOP00001")).toEqual({ changed: 1, skipped: 1 });
        expect((await db.items.get([USER_ID, "BOOK0001"]))!.collections).toEqual(["ALPHA001"]);
    });

    test("trash: the item is marked deleted and leaves the lists", async () => {
        await book("BOOK0001", { collections: ["TOP00001"] }, { collections: ["TOP00001"] });
        expect(await service.trashItems(USER_ID, ["BOOK0001"])).toEqual({ changed: 1, skipped: 0 });
        const row = (await db.items.get([USER_ID, "BOOK0001"]))!;
        expect(row.trashed).toBe(1);
        expect((row.raw.data as { deleted?: unknown }).deleted).toBe(1);
        expect(await service.listItems({ libraryID: USER_ID, collectionKey: "TOP00001", subcollections: false })).toEqual([]);
    });

    test("a read-only library refuses edits", async () => {
        const h2 = await createServiceHarness({ libraries: [{ id: USER_ID, mode: "readonly" }] });
        const ro = new EvoLibraryService(h2.settings, h2.library);
        await book("BOOK0001");
        await expect(ro.addToCollection(USER_ID, ["BOOK0001"], "TOP00001")).rejects.toThrow(/read-only/);
    });

    test("filename parts: first main creator's last name, year, short title (else the title)", async () => {
        await book("BOOK0001", {}, { shortTitle: "Lebendige Kräfte" });
        expect(await service.filenameParts(USER_ID, "BOOK0001")).toEqual({
            lastName: "Schmidgen",
            year: "2005",
            shortTitle: "Lebendige Kräfte",
            title: "Book BOOK0001",
            itemType: "book",
        });
        await book("BOOK0002");
        expect((await service.filenameParts(USER_ID, "BOOK0002"))!.shortTitle).toBe("Book BOOK0002");
    });

    test("the name of a saved file: the template over those parts, made safe", async () => {
        await book("BOOK0001", {}, { shortTitle: "Lebendige  Kräfte: <i>Helmholtz</i> und die Nerven" });
        expect(await service.attachFilename(USER_ID, "BOOK0001")).toEqual({ name: "schmidgen_2005_lebendige-kräfte" });
        service.updateSettings({ ...h.settings, evoAttachFilename: "{{ year }} {{ lastName }}" });
        expect(await service.attachFilename(USER_ID, "BOOK0001")).toEqual({ name: "2005 Schmidgen" });
        service.updateSettings({ ...h.settings, evoAttachFilename: "{% if %}" });
        const failed = await service.attachFilename(USER_ID, "BOOK0001");
        expect(failed.name).toBe("schmidgen_2005_lebendige-kräfte");
        expect(failed.problem).toMatch(/failed/);
        service.updateSettings({ ...h.settings, evoAttachFilename: "{{ nothing }}" });
        expect((await service.attachFilename(USER_ID, "BOOK0001")).problem).toMatch(/gave nothing/);
        expect(await service.attachFilename(USER_ID, "MISSING1")).toEqual({ name: "" });
        await book("BOOK0002", {}, { shortTitle: "Grammophon" });
        service.updateSettings({ ...h.settings, evoAttachFilename: "" });
        expect((await service.attachFilename(USER_ID, "BOOK0002")).name).toBe("schmidgen_2005_grammophon");
    });

    test("collections renamed or moved in Zotero show here at once", async () => {
        await seedCollection({ libraryID: USER_ID, key: "TOP00001", name: "Top" });
        const before = await service.collectionInfo(USER_ID, "TOP00001");
        expect(before?.name).toBe("Top");
        await service.collectionWritten(USER_ID, "TOP00001", { name: "Renamed", parentCollection: "PARENT01" }, 42);
        const after = await service.collectionInfo(USER_ID, "TOP00001");
        expect(after).toEqual({ version: 42, name: "Renamed", parentCollection: "PARENT01" });
        await service.collectionWritten(USER_ID, "TOP00001", { parentCollection: false }, 43);
        expect((await service.collectionInfo(USER_ID, "TOP00001"))?.parentCollection).toBe("");
    });

    test("the item pane: a note's date added and parent; an item's child notes", async () => {
        await book("BOOK0001");
        const note = (
            key: string,
            title: string,
            over: Partial<AnyIDBZoteroItem> = {},
        ) =>
            seedItem({
                libraryID: USER_ID,
                key,
                itemType: "note",
                parentItem: "BOOK0001",
                title,
                raw: raw(key, {
                    itemType: "note",
                    parentItem: "BOOK0001",
                    note: `<p>${title}</p>`,
                    dateAdded: "2026-12-05T09:30:00Z",
                }),
                ...over,
            } as Partial<AnyIDBZoteroItem> & {
                libraryID: number;
                key: string;
            });
        await note("NOTE0002", "Zeta");
        await note("NOTE0001", "Alpha");
        await note("NOTE0003", "Trashed", { trashed: 1 });

        const item = (await service.itemDetails(USER_ID, "BOOK0001"))!;
        expect(item.notes).toEqual([
            { key: "NOTE0001", title: "Alpha" },
            { key: "NOTE0002", title: "Zeta" },
        ]);
        expect(item.parent).toBeNull();

        const child = (await service.itemDetails(USER_ID, "NOTE0001"))!;
        expect(child.dateAdded).toBe("2026-12-05T09:30:00Z");
        expect(child.parent).toEqual({
            key: "BOOK0001",
            title: "Book BOOK0001",
            itemType: "book",
        });
        expect(child.notes).toEqual([]);
    });

    test("the item pane names the item's collections", async () => {
        await book("BOOK0001", {}, { collections: ["SUB00001", "TOP00001", "GONE0001"] });
        const details = await service.itemDetails(USER_ID, "BOOK0001");
        expect(details?.collections).toEqual([
            { key: "SUB00001", name: "Kittler" },
            { key: "TOP00001", name: "Media" },
        ]);
    });
});
