/**
 * ZotFlow Evo (fork): folder paths on this computer, kept per device, not in
 * data.json. data.json goes wherever the vault syncs, and a path set on a Mac
 * (`/Users/…/Zotero/storage`) is wrong on a Windows computer (`C:\Users\…`)
 * and on another Mac with another user name. These are kept in Obsidian's
 * local storage for this vault on this device (`App.saveLocalStorage`).
 *
 * The first time a device loads settings without its own record, the paths
 * in data.json are taken over, each only if it exists on this device (on
 * the desktop; elsewhere none is of use). From then on data.json holds them
 * empty. See FORK.md.
 */

import { Platform } from "obsidian";

import type { ZotFlowSettings } from "settings/types";

/** The settings that hold a folder on this computer. */
export const DEVICE_PATH_KEYS = [
    "zoteroStoragePath",
    "evoZoteroDataDir",
    "linkedAttachmentBaseDir",
] as const;

type DevicePathKey = (typeof DEVICE_PATH_KEYS)[number];

/** What is kept for this device. */
export interface DevicePaths {
    zoteroStoragePath: string;
    evoZoteroDataDir: string;
    linkedAttachmentBaseDir: string;
    /** A group's shared folder on this computer, by its config's id. */
    groupFolders: Record<string, string>;
}

export const DEVICE_PATHS_STORAGE_KEY = "zotflow-evo-device-paths";

/** What of `App` this needs (passed in, for the tests). */
export interface LocalStore {
    loadLocalStorage(key: string): unknown;
    saveLocalStorage(key: string, value: unknown): void;
}

type Settings = Pick<ZotFlowSettings, DevicePathKey | "evoGroupFolders">;

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The record stored for this device, or null when it has none yet. */
export function readDevicePaths(store: LocalStore): DevicePaths | null {
    let raw: unknown;
    try {
        raw = store.loadLocalStorage(DEVICE_PATHS_STORAGE_KEY);
    } catch {
        return null;
    }
    if (typeof raw === "string") {
        try {
            raw = JSON.parse(raw) as unknown;
        } catch {
            return null;
        }
    }
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const folders: Record<string, string> = {};
    if (r.groupFolders && typeof r.groupFolders === "object") {
        for (const [id, folder] of Object.entries(r.groupFolders)) {
            if (typeof folder === "string") folders[id] = folder;
        }
    }
    return {
        zoteroStoragePath: str(r.zoteroStoragePath),
        evoZoteroDataDir: str(r.evoZoteroDataDir),
        linkedAttachmentBaseDir: str(r.linkedAttachmentBaseDir),
        groupFolders: folders,
    };
}

/** The paths as the settings hold them now. */
export function devicePathsOf(settings: Settings): DevicePaths {
    const groupFolders: Record<string, string> = {};
    for (const c of settings.evoGroupFolders ?? []) {
        if (c?.id && c.folder) groupFolders[c.id] = c.folder;
    }
    return {
        zoteroStoragePath: settings.zoteroStoragePath ?? "",
        evoZoteroDataDir: settings.evoZoteroDataDir ?? "",
        linkedAttachmentBaseDir: settings.linkedAttachmentBaseDir ?? "",
        groupFolders,
    };
}

/**
 * Puts this device's paths into `settings` (in place), after data.json was
 * read. With no record yet, the paths data.json holds are taken over where
 * `exists` says they are on this device, and the record is written.
 */
export function applyDevicePaths(
    settings: Settings,
    store: LocalStore,
    exists: (path: string) => boolean,
): void {
    let paths = readDevicePaths(store);
    if (!paths) {
        const found = devicePathsOf(settings);
        const keep = (p: string) => (p.trim() && exists(p.trim()) ? p : "");
        paths = {
            zoteroStoragePath: keep(found.zoteroStoragePath),
            evoZoteroDataDir: keep(found.evoZoteroDataDir),
            linkedAttachmentBaseDir: keep(found.linkedAttachmentBaseDir),
            groupFolders: Object.fromEntries(
                Object.entries(found.groupFolders)
                    .map(([id, f]) => [id, keep(f)] as const)
                    .filter(([, f]) => f),
            ),
        };
        writeDevicePaths(store, paths);
    }
    settings.zoteroStoragePath = paths.zoteroStoragePath;
    settings.evoZoteroDataDir = paths.evoZoteroDataDir;
    settings.linkedAttachmentBaseDir = paths.linkedAttachmentBaseDir;
    for (const c of settings.evoGroupFolders ?? []) {
        if (c) c.folder = paths.groupFolders[c.id] ?? "";
    }
}

export function writeDevicePaths(store: LocalStore, paths: DevicePaths): void {
    try {
        store.saveLocalStorage(DEVICE_PATHS_STORAGE_KEY, JSON.stringify(paths));
    } catch {
        // Local storage unavailable: the paths stay in memory this session.
    }
}

/** Saves this device's paths from `settings`. */
export function saveDevicePaths(settings: Settings, store: LocalStore): void {
    writeDevicePaths(store, devicePathsOf(settings));
}

/** A copy of `settings` for data.json: the folder paths empty. */
export function stripDevicePaths<T extends Settings>(settings: T): T {
    return {
        ...settings,
        zoteroStoragePath: "",
        evoZoteroDataDir: "",
        linkedAttachmentBaseDir: "",
        evoGroupFolders: (settings.evoGroupFolders ?? []).map((c) =>
            c ? { ...c, folder: "" } : c,
        ),
    };
}

/** Whether a folder exists on this computer (desktop app; false elsewhere). */
export function folderExists(path: string): boolean {
    if (!Platform.isDesktop) return false;
    if (!Platform.isDesktopApp) return false;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- Node builtin, desktop only
        const fs = require("fs") as typeof import("fs");
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- as above
        const os = require("os") as typeof import("os");
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- as above
        const nodePath = require("path") as typeof import("path");
        const full = path.startsWith("~")
            ? nodePath.join(os.homedir(), path.slice(1))
            : path;
        return fs.statSync(full).isDirectory();
    } catch {
        return false;
    }
}
