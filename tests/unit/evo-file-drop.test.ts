/**
 * ZotFlow Evo: files dropped on a collection (`ui/evo-library/file-drop`):
 * a PDF's metadata is retrieved unless Shift was held; a match becomes a
 * parent item in that collection with the PDF under it ("PDF"); otherwise
 * the file stays on its own, titled by its name. The recognizer, the web
 * API writer and the Document Worker are stood in for.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
    outcome: ((): Record<string, unknown> => ({}))(),
    recognized: 0,
    recognizerData: [] as unknown[],
    written: [] as [number, Record<string, unknown>[]][],
    attached: [] as unknown[][],
    standalone: [] as unknown[][],
    synced: [] as number[],
    notices: [] as [string, string][],
    refusal: null as string | null,
    shared: false,
}));

vi.mock("services/services", () => ({
    services: {
        app: { vault: { readBinary: () => Promise.resolve(new ArrayBuffer(0)) } },
        notificationService: {
            notify: (type: string, message: string) => state.notices.push([type, message]),
        },
        logService: { error: () => {}, warn: () => {} },
    },
}));
vi.mock("bridge", () => ({
    workerBridge: {
        documentWorker: {
            getRecognizerData: (buf: ArrayBuffer) => {
                state.recognizerData.push(buf.byteLength);
                return Promise.resolve({ pages: [[1, 1, ["w"]]] });
            },
        },
    },
}));
vi.mock("utils/zotero-translate/recognize", () => ({
    recognizePdf: (data: Record<string, unknown>) => {
        state.recognized++;
        state.recognizerData.push(data.fileName);
        return Promise.resolve(state.outcome);
    },
}));
vi.mock("connector/web-api", () => ({
    WebApiConnector: class {
        writeItems(libraryID: number, items: Record<string, unknown>[]) {
            state.written.push([libraryID, structuredClone(items)]);
            return Promise.resolve(items.map((i) => ({ key: typeof i.key === "string" ? i.key : "NEW" })));
        }
        attachFile(...args: unknown[]) {
            state.attached.push(args);
            return Promise.resolve("ATT");
        }
        standaloneFile(...args: unknown[]) {
            state.standalone.push(args);
            return Promise.resolve("STD");
        }
        syncSoon(libraryID: number) {
            state.synced.push(libraryID);
        }
    },
}));
vi.mock("ui/evo-library/attach-file", () => ({
    attachRefusal: () => state.refusal,
    lookupIsbn: () => Promise.resolve(null),
}));
vi.mock("ui/evo-library/shared-folder", () => ({ sharedFolderOf: () => (state.shared ? {} : null) }));
vi.mock("ui/evo-library/actions", () => ({ EVO_ITEMS_MIME: "application/x-zotflow-evo-items" }));

import { addDroppedFiles, dragHasFiles } from "ui/evo-library/file-drop";

const PDF = new TextEncoder().encode("%PDF-1.7 hello").buffer;
const file = (name: string, bytes: ArrayBuffer = PDF, type = "") => ({
    name,
    type,
    read: () => Promise.resolve(bytes.slice(0)),
});
const target = { libraryID: 7, collectionKey: "COLL1234" };

beforeEach(() => {
    state.outcome = { status: "no-match" };
    state.recognized = 0;
    state.recognizerData = [];
    state.written = [];
    state.attached = [];
    state.standalone = [];
    state.synced = [];
    state.notices = [];
    state.refusal = null;
    state.shared = false;
});

describe("dropping files on a collection", () => {
    it("a recognized PDF: a parent item in the collection, the PDF under it as “PDF”", async () => {
        state.outcome = {
            status: "recognized",
            via: "DOI",
            items: [
                {
                    key: "PARENT01",
                    version: 0,
                    itemType: "journalArticle",
                    title: "A Paper",
                    date: "2014",
                    creators: [{ lastName: "Klein", firstName: "M", creatorType: "author" }],
                },
                { itemType: "note", parentItem: "PARENT01", note: "n" },
            ],
        };
        await addDroppedFiles([file("scan.pdf")], target, true);
        expect(state.recognizerData).toEqual([PDF.byteLength, "scan.pdf"]);
        expect(state.written).toHaveLength(1);
        const [libraryID, items] = state.written[0]!;
        expect(libraryID).toBe(7);
        expect(items[0]).toMatchObject({ key: "PARENT01", collections: ["COLL1234"] });
        expect(items[1]).toMatchObject({ itemType: "note", parentItem: "PARENT01" });
        expect(items[1]).not.toHaveProperty("collections");
        const [to, sent, parts, options] = state.attached[0]!;
        expect(to).toEqual({ libraryID: 7, key: "PARENT01" });
        expect(sent).toMatchObject({ contentType: "application/pdf", extension: "pdf" });
        expect(parts).toMatchObject({ lastName: "Klein", year: "2014", title: "A Paper" });
        expect(options).toEqual({ title: "PDF", url: "" });
        expect(state.standalone).toHaveLength(0);
        expect(state.synced).toEqual([7]);
        expect(state.notices.at(-1)).toEqual(["success", "Added “A Paper”."]);
    });

    it("no match: the PDF on its own in the collection, titled by its name", async () => {
        await addDroppedFiles([file("My Scan.v2.pdf")], target, true);
        expect(state.recognized).toBe(1);
        expect(state.written).toHaveLength(0);
        const [to, sent] = state.standalone[0]!;
        expect(to).toEqual(target);
        expect(sent).toMatchObject({ title: "My Scan.v2", extension: "pdf", contentType: "application/pdf" });
        expect(state.notices.at(-1)?.[1]).toMatch(/No metadata found/);
    });

    it("a PDF without text: on its own, and said why", async () => {
        state.outcome = { status: "no-text" };
        await addDroppedFiles([file("a.pdf")], target, true);
        expect(state.standalone).toHaveLength(1);
        expect(state.notices.at(-1)?.[1]).toMatch(/no text/);
    });

    it("Shift held: no retrieval, the PDF on its own", async () => {
        await addDroppedFiles([file("a.pdf")], target, false);
        expect(state.recognized).toBe(0);
        expect(state.recognizerData).toHaveLength(0);
        expect(state.standalone).toHaveLength(1);
        expect(state.synced).toEqual([7]);
    });

    it("a file that is no PDF is added without retrieval", async () => {
        const txt = new TextEncoder().encode("plain").buffer;
        await addDroppedFiles([file("notes.txt", txt, "text/plain")], { libraryID: 7, collectionKey: null }, true);
        expect(state.recognized).toBe(0);
        const [to, sent] = state.standalone[0]!;
        expect(to).toEqual({ libraryID: 7, collectionKey: null });
        expect(sent).toMatchObject({ contentType: "text/plain", extension: "txt", title: "notes" });
    });

    it("several files, one after another; one that fails does not stop the rest", async () => {
        let n = 0;
        const bad = { name: "bad.pdf", type: "", read: () => Promise.reject(new Error("unreadable")) };
        await addDroppedFiles([file("1.pdf"), bad, file("3.pdf")], target, false);
        n = state.standalone.length;
        expect(n).toBe(2);
        expect(state.notices.some(([t, m]) => t === "error" && m.includes("bad.pdf"))).toBe(true);
    });

    it("a library that cannot take files: nothing is sent", async () => {
        state.refusal = "No Zotero API key is set.";
        await addDroppedFiles([file("a.pdf")], target, true);
        expect(state.recognized + state.standalone.length + state.written.length).toBe(0);
        expect(state.notices).toEqual([["warning", "No Zotero API key is set."]]);
        state.refusal = null;
        state.shared = true;
        await addDroppedFiles([file("a.pdf")], target, true);
        expect(state.standalone).toHaveLength(0);
        expect(state.notices.at(-1)?.[1]).toMatch(/shared folder/);
    });

    it("dragHasFiles: system files yes, items dragged out of a table no", () => {
        const dt = (types: string[]) => ({ types, files: [] }) as unknown as DataTransfer;
        expect(dragHasFiles(dt(["Files"]))).toBe(true);
        expect(dragHasFiles(dt(["application/x-zotflow-evo-items", "Files"]))).toBe(false);
        expect(dragHasFiles(dt(["text/plain"]))).toBe(false);
    });
});
