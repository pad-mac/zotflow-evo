/**
 * ZotFlow Evo: `ui/evo-library/reveal-file.ts` — "Open in default app": the
 * file on disk where there is one, else a copy in the temporary folder.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Platform } from "obsidian";

const state = vi.hoisted(() => ({
    items: new Map<string, unknown>(),
    blob: null as Blob | null,
    notices: [] as [string, string][],
}));

vi.mock("bridge", () => ({
    workerBridge: {
        dbHelper: {
            getItem: async (_lib: number, key: string) => state.items.get(key),
            getAttachments: async () => [],
        },
        attachment: { fileBlob: async () => state.blob },
    },
}));

vi.mock("services/services", () => ({
    services: {
        settings: {
            linkedAttachmentBaseDir: "",
            zoteroStoragePath: "",
            evoZoteroDataDir: "",
            evoGroupFolders: [],
        },
        notificationService: {
            notify: (kind: string, text: string) =>
                state.notices.push([kind, text]),
        },
        logService: { error: vi.fn(), warn: vi.fn() },
    },
}));

import {
    externalCopyPath,
    openItemFileExternally,
} from "ui/evo-library/reveal-file";

import type { DesktopModules } from "ui/evo-library/reveal-file";

const join = (...parts: string[]) => parts.join("/");

function fakeModules(onDisk: string[], openError = "") {
    const written: [string, number][] = [];
    const opened: string[] = [];
    const modules = {
        fs: {
            statSync: (p: string) => {
                if (!onDisk.includes(p)) throw new Error("ENOENT");
                return { isFile: () => true };
            },
            promises: {
                mkdir: async () => undefined,
                writeFile: async (p: string, bytes: Uint8Array) => {
                    written.push([p, bytes.length]);
                },
            },
        },
        path: { join, dirname: (p: string) => p.slice(0, p.lastIndexOf("/")) },
        os: { homedir: () => "/home/u", tmpdir: () => "/tmp" },
        shell: {
            showItemInFolder: () => {},
            openPath: async (p: string) => {
                opened.push(p);
                return openError;
            },
        },
    } as unknown as DesktopModules;
    return { modules, written, opened };
}

const attachment = (key: string, data: Record<string, string>) => ({
    libraryID: 1,
    key,
    itemType: "attachment",
    raw: { data },
});

beforeEach(() => {
    state.items.clear();
    state.blob = null;
    state.notices = [];
    (Platform as { isDesktopApp: boolean }).isDesktopApp = true;
});

describe("externalCopyPath", () => {
    it("puts a copy in its own folder under the temporary folder", () => {
        expect(externalCopyPath("/tmp", 1, "ABCD1234", "a.pdf", join)).toBe(
            "/tmp/zotflow-evo/1-ABCD1234/a.pdf",
        );
    });

    it("refuses names that could leave that folder", () => {
        expect(externalCopyPath("/tmp", 1, "ABCD1234", "../a.pdf", join)).toBeNull();
        expect(externalCopyPath("/tmp", 1, "..", "a.pdf", join)).toBeNull();
        expect(externalCopyPath("/tmp", 1, "ABCD1234", undefined, join)).toBeNull();
    });
});

describe("openItemFileExternally", () => {
    it("opens the file on disk, without a copy", async () => {
        state.items.set("L1", attachment("L1", { linkMode: "linked_file", path: "/papers/a.pdf" }));
        const fake = fakeModules(["/papers/a.pdf"]);
        await openItemFileExternally(1, "L1", () => fake.modules);
        expect(fake.opened).toEqual(["/papers/a.pdf"]);
        expect(fake.written).toEqual([]);
        expect(state.notices).toEqual([]);
    });

    it("opens a copy of a stored file that is not on disk, and says so", async () => {
        state.items.set("S1", attachment("S1", { linkMode: "imported_file", filename: "b.pdf" }));
        state.blob = new Blob([new Uint8Array([1, 2, 3])]);
        const fake = fakeModules([]);
        await openItemFileExternally(1, "S1", () => fake.modules);
        expect(fake.written).toEqual([["/tmp/zotflow-evo/1-S1/b.pdf", 3]]);
        expect(fake.opened).toEqual(["/tmp/zotflow-evo/1-S1/b.pdf"]);
        expect(state.notices.map(([kind]) => kind)).toEqual(["info"]);
    });

    it("opens nothing for a link, nor for a linked file that is missing", async () => {
        state.items.set("U1", attachment("U1", { linkMode: "linked_url" }));
        state.items.set("L2", attachment("L2", { linkMode: "linked_file", path: "/gone.pdf", filename: "gone.pdf" }));
        state.blob = new Blob([new Uint8Array([1])]);
        const fake = fakeModules([]);
        await openItemFileExternally(1, "U1", () => fake.modules);
        await openItemFileExternally(1, "L2", () => fake.modules);
        expect(fake.opened).toEqual([]);
        expect(fake.written).toEqual([]);
        expect(state.notices.map(([kind]) => kind)).toEqual(["warning", "warning"]);
    });

    it("says so when the system has no app for the file", async () => {
        state.items.set("L1", attachment("L1", { linkMode: "linked_file", path: "/papers/a.xyz" }));
        const fake = fakeModules(["/papers/a.xyz"], "No application");
        await openItemFileExternally(1, "L1", () => fake.modules);
        expect(state.notices).toEqual([["warning", "The system has no app to open this file."]]);
    });

    it("does nothing off the desktop app", async () => {
        (Platform as { isDesktopApp: boolean }).isDesktopApp = false;
        const fake = fakeModules([]);
        await openItemFileExternally(1, "L1", () => fake.modules);
        expect(fake.opened).toEqual([]);
        expect(state.notices.length).toBe(1);
    });
});
