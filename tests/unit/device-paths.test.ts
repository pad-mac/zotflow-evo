import { describe, expect, test } from "vitest";

import {
    applyDevicePaths,
    DEVICE_PATHS_STORAGE_KEY,
    readDevicePaths,
    saveDevicePaths,
    stripDevicePaths,
} from "utils/device-paths";

import type { LocalStore } from "utils/device-paths";
import type { SharedFolderConfig } from "utils/evo-shared-folder";

function store(initial?: unknown): LocalStore & { data: Map<string, unknown> } {
    const data = new Map<string, unknown>();
    if (initial !== undefined) data.set(DEVICE_PATHS_STORAGE_KEY, initial);
    return {
        data,
        loadLocalStorage: (key) => data.get(key) ?? null,
        saveLocalStorage: (key, value) => void data.set(key, value),
    };
}

const group = (id: string, folder: string) =>
    ({ id, libraryID: 7, mode: "folder", folder }) as SharedFolderConfig;

function settings(over: Record<string, unknown> = {}) {
    return {
        zoteroStoragePath: "/Users/me/Zotero/storage",
        evoZoteroDataDir: "/Users/me/Zotero",
        linkedAttachmentBaseDir: "/Users/me/Papers",
        evoGroupFolders: [group("abc", "/Users/me/HU-Box")],
        ...over,
    };
}

describe("folder paths kept per device", () => {
    test("first load on a device: paths from data.json that exist here are taken over and recorded", () => {
        const s = settings();
        const local = store();
        const here = new Set(["/Users/me/Zotero/storage", "/Users/me/HU-Box"]);
        applyDevicePaths(s, local, (p) => here.has(p));
        expect(s.zoteroStoragePath).toBe("/Users/me/Zotero/storage");
        expect(s.evoZoteroDataDir).toBe("");
        expect(s.linkedAttachmentBaseDir).toBe("");
        expect(s.evoGroupFolders[0]!.folder).toBe("/Users/me/HU-Box");
        expect(readDevicePaths(local)).toEqual({
            zoteroStoragePath: "/Users/me/Zotero/storage",
            evoZoteroDataDir: "",
            linkedAttachmentBaseDir: "",
            groupFolders: { abc: "/Users/me/HU-Box" },
        });
    });

    test("a Mac's paths in data.json are not taken over on a Windows computer", () => {
        const s = settings();
        applyDevicePaths(s, store(), () => false);
        expect(s.zoteroStoragePath).toBe("");
        expect(s.evoGroupFolders[0]!.folder).toBe("");
    });

    test("a device with its own record keeps it, whatever data.json says", () => {
        const s = settings();
        const local = store(
            JSON.stringify({
                zoteroStoragePath: "C:\\Users\\me\\Zotero\\storage",
                evoZoteroDataDir: "",
                linkedAttachmentBaseDir: "D:\\Papers",
                groupFolders: { abc: "C:\\HU-Box" },
            }),
        );
        applyDevicePaths(s, local, () => true);
        expect(s.zoteroStoragePath).toBe("C:\\Users\\me\\Zotero\\storage");
        expect(s.evoZoteroDataDir).toBe("");
        expect(s.linkedAttachmentBaseDir).toBe("D:\\Papers");
        expect(s.evoGroupFolders[0]!.folder).toBe("C:\\HU-Box");
    });

    test("saved here, and data.json gets them empty", () => {
        const s = settings();
        const local = store();
        saveDevicePaths(s, local);
        expect(readDevicePaths(local)?.groupFolders).toEqual({
            abc: "/Users/me/HU-Box",
        });
        const forDataJson = stripDevicePaths(s);
        expect(forDataJson.zoteroStoragePath).toBe("");
        expect(forDataJson.evoZoteroDataDir).toBe("");
        expect(forDataJson.linkedAttachmentBaseDir).toBe("");
        expect(forDataJson.evoGroupFolders[0]!.folder).toBe("");
        // The settings in use keep them.
        expect(s.zoteroStoragePath).toBe("/Users/me/Zotero/storage");
        expect(s.evoGroupFolders[0]!.folder).toBe("/Users/me/HU-Box");
    });

    test("a broken record counts as none", () => {
        expect(readDevicePaths(store("{not json"))).toBeNull();
        expect(readDevicePaths(store(42))).toBeNull();
    });
});
