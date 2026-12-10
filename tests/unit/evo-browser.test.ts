/**
 * ZotFlow Evo: `ui/tree-view/evo-browser.ts` — what "open this item" opens.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { openItemPrimaryAttachment } from "ui/tree-view/evo-browser";

import type { App } from "obsidian";

interface MockState {
    attachments: {
        libraryID: number;
        key: string;
        itemType: string;
        raw: { data: { contentType: string; linkMode?: string } };
    }[];
    item: unknown;
    opened: string[];
    modals: { parent: unknown; choices: string[] }[];
    notices: string[];
}

const state = vi.hoisted(() => ({
    attachments: [],
    item: null,
    opened: [],
    modals: [],
    notices: [],
})) as unknown as MockState;

vi.mock("bridge", () => ({
    workerBridge: {
        dbHelper: {
            getAttachments: () => Promise.resolve(state.attachments),
            getItem: () => Promise.resolve(state.item),
        },
    },
}));
vi.mock("services/services", () => ({
    services: {
        notificationService: {
            notify: (_type: string, m: string) => state.notices.push(m),
        },
    },
}));
vi.mock("utils/viewer", () => ({
    openAttachment: (_libraryID: number, key: string) => {
        state.opened.push(key);
        return Promise.resolve();
    },
}));
vi.mock("ui/modals/attachment-suggest", () => ({
    AttachmentSelectModal: class {
        constructor(_app: unknown, parent: unknown, attachments: { key: string }[]) {
            state.modals.push({ parent, choices: attachments.map((a) => a.key) });
        }
        open() {}
    },
}));

const app = {} as App;
const file = (key: string, contentType: string) => ({
    libraryID: 1,
    key,
    itemType: "attachment",
    raw: { data: { contentType } },
});

beforeEach(() => {
    state.attachments = [];
    state.item = null;
    state.opened = [];
    state.modals = [];
    state.notices = [];
});

describe("openItemPrimaryAttachment", () => {
    it("opens the one PDF, EPUB or snapshot an item has, ignoring other files", async () => {
        state.attachments = [file("ZIP1", "application/zip"), file("PDF1", "application/pdf")];
        expect(await openItemPrimaryAttachment(1, "ITEM", app)).toBe(true);
        expect(state.opened).toEqual(["PDF1"]);
        expect(state.modals).toEqual([]);
    });

    it("a PDF comes before an EPUB before a snapshot: no question", async () => {
        state.attachments = [file("HTML", "text/html"), file("EPUB", "application/epub+zip"), file("PDF1", "application/pdf")];
        state.item = { key: "ITEM" };
        expect(await openItemPrimaryAttachment(1, "ITEM", app)).toBe(true);
        expect(state.opened).toEqual(["PDF1"]);
        expect(state.modals).toEqual([]);
        state.opened = [];
        state.attachments = [file("HTML", "text/html"), file("EPUB", "application/epub+zip")];
        await openItemPrimaryAttachment(1, "ITEM", app);
        expect(state.opened).toEqual(["EPUB"]);
    });

    it("a link (Google Books, say) never counts", async () => {
        state.attachments = [
            { ...file("LINK", "text/html"), raw: { data: { contentType: "text/html", linkMode: "linked_url" } } },
            file("SNAP", "text/html"),
        ];
        state.item = { key: "ITEM" };
        expect(await openItemPrimaryAttachment(1, "ITEM", app)).toBe(true);
        expect(state.opened).toEqual(["SNAP"]);
        state.opened = [];
        state.attachments = [{ ...file("LINK", "text/html"), raw: { data: { contentType: "text/html", linkMode: "linked_url" } } }];
        expect(await openItemPrimaryAttachment(1, "ITEM", app, { quiet: true })).toBe(false);
        expect(state.opened).toEqual([]);
    });

    it("asks only between several of the best kind", async () => {
        state.attachments = [file("PDF1", "application/pdf"), file("EPUB", "application/epub+zip"), file("PDF2", "application/pdf")];
        state.item = { key: "ITEM" };
        expect(await openItemPrimaryAttachment(1, "ITEM", app)).toBe(true);
        expect(state.opened).toEqual([]);
        expect(state.modals).toEqual([{ parent: state.item, choices: ["PDF1", "PDF2"] }]);
    });

    it("opens the item itself when it is a file without a parent", async () => {
        state.item = file("LONE", "application/pdf");
        expect(await openItemPrimaryAttachment(1, "LONE", app)).toBe(true);
        expect(state.opened).toEqual(["LONE"]);
    });

    it("says so when there is nothing to open — unless asked to be quiet", async () => {
        state.attachments = [file("ZIP1", "application/zip")];
        state.item = { key: "ITEM", itemType: "journalArticle" };
        expect(await openItemPrimaryAttachment(1, "ITEM", app)).toBe(false);
        expect(state.notices).toHaveLength(1);
        expect(await openItemPrimaryAttachment(1, "ITEM", app, { quiet: true })).toBe(false);
        expect(state.notices).toHaveLength(1);
        expect(state.opened).toEqual([]);
    });
});
