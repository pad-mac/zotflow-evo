/**
 * ZotFlow Evo (fork): an item's file shown in the system's file manager
 * (Explorer, Finder) — "Show file in …" in the library's and the item
 * pane's menus. Desktop only. A file is on this computer's disk when it is
 * a linked file, or a stored file Zotero has synced into its storage folder
 * (the "Zotero storage" setting's folder, else `storage` in Zotero's data
 * folder). One only in ZotFlow's cache is not on disk. See FORK.md.
 */
import { Platform } from "obsidian";

import { workerBridge } from "bridge";
import { services } from "services/services";
import {
    attachmentKind,
    choosePrimaryAttachment,
} from "utils/evo-library-model";
import {
    isValidSharedFilename,
    nameVariants,
    sharedFolderFor,
} from "utils/evo-shared-folder";

import type { AttachmentData } from "types/zotero-item";
import type { IDBZoteroItem } from "types/db-schema";

type Attachment = IDBZoteroItem<AttachmentData>;

/** What of an attachment's data its place on disk depends on. */
export interface FileFacts {
    linkMode?: string;
    path?: string;
    filename?: string;
    contentType?: string;
}

const factsOf = (a: Attachment): FileFacts => a.raw?.data ?? {};

/** What of the settings the paths depend on. */
export interface FilePathSettings {
    linkedAttachmentBaseDir: string;
    zoteroStoragePath: string;
    evoZoteroDataDir: string;
}

/**
 * A group with a shared folder (Sync, "Group shared folders"): its stored
 * files are in that folder under their names; with WebDAV, only Zotero's
 * storage folder holds a copy on this computer.
 */
export interface SharedPlace {
    mode: "folder" | "webdav";
    folder: string;
}

/** What of Node's `path` and `os` is used (passed in, for the tests). */
export interface PathTools {
    join(...parts: string[]): string;
    home: string;
}

const LINKED_PREFIX = "attachments:";

/** One segment of a path, refused when it could leave its folder. */
function segment(value: string | undefined): string | null {
    if (!value || value === "." || value === "..") return null;
    if (value.includes("/") || value.includes("\\")) return null;
    return value;
}

function expandHome(dir: string, tools: PathTools): string {
    return dir.startsWith("~") ? tools.join(tools.home, dir.slice(1)) : dir;
}

/**
 * Where an attachment's file may be on disk, most likely first. Empty when
 * it has none (a link, or a stored file without a name).
 */
export function attachmentPathCandidates(
    data: FileFacts,
    key: string,
    settings: FilePathSettings,
    tools: PathTools,
    shared: SharedPlace | null = null,
): string[] {
    if (data.linkMode === "linked_file") {
        const raw = data.path ?? "";
        if (!raw) return [];
        if (!raw.startsWith(LINKED_PREFIX)) return [raw];
        const base = settings.linkedAttachmentBaseDir.trim();
        if (!base) return [];
        return [
            tools.join(
                expandHome(base, tools),
                raw.slice(LINKED_PREFIX.length),
            ),
        ];
    }
    if (data.linkMode !== "imported_file" && data.linkMode !== "imported_url")
        return [];
    const name = segment(data.filename);
    const folder = segment(key);
    if (!name || !folder) return [];
    const storages: string[] = [];
    const storage = settings.zoteroStoragePath.trim();
    if (storage) storages.push(expandHome(storage, tools));
    const dataDir = settings.evoZoteroDataDir.trim();
    storages.push(
        tools.join(
            dataDir ? expandHome(dataDir, tools) : tools.join(tools.home, "Zotero"),
            "storage",
        ),
    );
    const inStorage = [...new Set(storages)].map((dir) =>
        tools.join(dir, folder, name),
    );
    if (!shared) return inStorage;
    // The Zotero plugin keeps a group's files in the shared folder; Zotero's
    // storage folder may hold a copy too (its WebDAV downloads).
    const sharedFolder = shared.folder.trim();
    const inShared =
        shared.mode === "folder" &&
        sharedFolder &&
        isValidSharedFilename(data.filename)
            ? nameVariants(data.filename).map((variant) =>
                  tools.join(expandHome(sharedFolder, tools), variant),
              )
            : [];
    return [...new Set([...inShared, ...inStorage])];
}

/** The attachment a row stands for: itself, or the item's file (the one a double click opens, else any with a file). */
async function attachmentOf(
    libraryID: number,
    key: string,
): Promise<Attachment | null> {
    const item = (await workerBridge.dbHelper.getItem(libraryID, key)) as
        | Attachment
        | null
        | undefined;
    if (!item) return null;
    if (item.itemType === "attachment") return item;
    const attachments = (await workerBridge.dbHelper.getAttachments(
        libraryID,
        key,
    )) as Attachment[];
    const kindOf = (a: Attachment) =>
        attachmentKind({
            contentType: factsOf(a).contentType,
            linkMode: factsOf(a).linkMode,
        });
    const { primary, choices } = choosePrimaryAttachment(attachments, kindOf);
    return (
        primary ??
        choices[0] ??
        attachments.find((a) => factsOf(a).linkMode === "linked_file") ??
        attachments.find((a) =>
            ["imported_file", "imported_url"].includes(
                factsOf(a).linkMode ?? "",
            ),
        ) ??
        null
    );
}

/** The menu entry's name on this system. */
export function revealFileTitle(): string {
    if (Platform.isMacOS) return "Show file in Finder";
    if (Platform.isWin) return "Show file in Explorer";
    return "Show file in the file manager";
}

/** Whether the menus offer it here (Node and Electron exist only in the desktop app). */
export function canRevealFiles(): boolean {
    return Platform.isDesktopApp;
}

export interface DesktopModules {
    fs: typeof import("fs");
    path: typeof import("path");
    os: typeof import("os");
    shell: {
        showItemInFolder(fullPath: string): void;
        /** Resolves to an error message, empty when it opened. */
        openPath(fullPath: string): Promise<string>;
    };
}

/** Node's and Electron's modules (the desktop app only). */
function desktopModules(): DesktopModules {
    if (!Platform.isDesktop) {
        throw new Error("Showing files needs the desktop app.");
    }
    if (!Platform.isDesktopApp) {
        throw new Error("Showing files needs the desktop app.");
    }
    // `require`, not `import()`: see readExternalBinaryFile() in
    // bridge/parent-host.ts.
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Node builtins, desktop only (checked above)
    const fs = require("fs") as DesktopModules["fs"];
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- as above
    const path = require("path") as DesktopModules["path"];
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- as above
    const os = require("os") as DesktopModules["os"];
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Electron's shell, desktop only
    const electron = require("electron") as { shell: DesktopModules["shell"] };
    return { fs, path, os, shell: electron.shell };
}

type Say = (text: string, kind?: "info" | "warning") => void;

const sayer: Say = (text, kind = "warning") =>
    services.notificationService.notify(kind, text);

/** Where a row's file is on this computer's disk; else why not. */
type Located =
    | { path: string; attachment: Attachment }
    | { path: null; attachment: Attachment | null; why: string };

async function locateItemFile(
    libraryID: number,
    key: string,
    modules: DesktopModules,
): Promise<Located> {
    const attachment = await attachmentOf(libraryID, key);
    if (!attachment) {
        return { path: null, attachment: null, why: "This item has no file." };
    }
    const { fs, path, os } = modules;
    const data = factsOf(attachment);
    const shared = sharedFolderFor(
        services.settings.evoGroupFolders,
        attachment.libraryID,
    );
    const candidates = attachmentPathCandidates(
        data,
        attachment.key,
        services.settings,
        { join: (...p) => path.join(...p), home: os.homedir() },
        shared,
    );
    const found = candidates.find((p) => {
        try {
            return fs.statSync(p).isFile();
        } catch {
            return false;
        }
    });
    if (found) return { path: found, attachment };
    const missing = (why: string): Located => ({
        path: null,
        attachment,
        why,
    });
    if (data.linkMode === "linked_file") {
        return missing(
            data.path?.startsWith(LINKED_PREFIX) &&
                !services.settings.linkedAttachmentBaseDir.trim()
                ? "This linked file's path is relative to Zotero's base folder for linked files; set that folder in ZotFlow's settings."
                : `The linked file is not on this computer: ${candidates[0] ?? data.path ?? ""}`,
        );
    }
    if (candidates.length === 0) {
        return missing("This item's file is not a file on disk (a link).");
    }
    if (shared?.mode === "folder") {
        return missing(
            `The file is not in this group's shared folder on this computer: ${candidates[0] ?? ""}`,
        );
    }
    if (shared?.mode === "webdav") {
        return missing(
            "This group's files are on its WebDAV server; Zotero's storage folder on this computer has no copy of this one.",
        );
    }
    return missing(
        "The file is not in Zotero's storage folder on this computer (ZotFlow keeps the files it downloads in its own cache, not as files). Zotero desktop puts it there once it has synced it.",
    );
}

/** Show the file of a row (an item or an attachment) in the system's file manager. */
export async function revealItemFile(
    libraryID: number,
    key: string,
): Promise<void> {
    if (!Platform.isDesktopApp) {
        sayer("Showing files is available in the desktop app only.");
        return;
    }
    try {
        const modules = desktopModules();
        const located = await locateItemFile(libraryID, key, modules);
        if (located.path === null) {
            sayer(located.why, located.attachment ? "warning" : "info");
            return;
        }
        modules.shell.showItemInFolder(located.path);
    } catch (e) {
        services.logService.error("Could not show the file", "EvoLibrary", e);
        sayer("Could not show the file.");
    }
}

/** The menu entry that opens a row's file in the system's app for it. */
export const OPEN_EXTERNALLY_TITLE = "Open in default app";

/**
 * Where a copy of a file that is not on disk (only in ZotFlow's cache, or
 * still on the server) is written to be opened: the system's temporary
 * folder, one folder per attachment, under the file's own name. Null when
 * the name could leave that folder.
 */
export function externalCopyPath(
    tmpDir: string,
    libraryID: number,
    key: string,
    filename: string | undefined,
    join: (...parts: string[]) => string,
): string | null {
    const name = segment(filename);
    const folder = segment(key);
    if (!name || !folder || !Number.isInteger(libraryID)) return null;
    return join(tmpDir, "zotflow-evo", `${libraryID}-${folder}`, name);
}

/**
 * Open the file of a row (an item or an attachment) in the system's own app
 * for it (the default PDF viewer, say). The file on disk where there is one;
 * otherwise a copy written to the temporary folder, which is said, since
 * changes made there stay in the copy.
 */
export async function openItemFileExternally(
    libraryID: number,
    key: string,
    /** Node's and Electron's modules (for the tests). */
    load: () => DesktopModules = desktopModules,
): Promise<void> {
    if (!Platform.isDesktopApp) {
        sayer("Opening files in other apps is available in the desktop app only.");
        return;
    }
    try {
        const modules = load();
        const located = await locateItemFile(libraryID, key, modules);
        let target: string;
        if (located.path !== null) target = located.path;
        else {
            const attachment = located.attachment;
            const data = attachment ? factsOf(attachment) : {};
            const stored =
                data.linkMode === "imported_file" ||
                data.linkMode === "imported_url";
            const copyPath =
                attachment && stored
                    ? externalCopyPath(
                          modules.os.tmpdir(),
                          attachment.libraryID,
                          attachment.key,
                          data.filename,
                          (...p) => modules.path.join(...p),
                      )
                    : null;
            if (!attachment || !copyPath) {
                sayer(located.why, attachment ? "warning" : "info");
                return;
            }
            const blob = await workerBridge.attachment.fileBlob(
                attachment.libraryID,
                attachment.key,
            );
            if (!blob) {
                sayer("Could not get this item's file.");
                return;
            }
            const bytes = new Uint8Array(await blob.arrayBuffer());
            await modules.fs.promises.mkdir(modules.path.dirname(copyPath), {
                recursive: true,
            });
            await modules.fs.promises.writeFile(copyPath, bytes);
            target = copyPath;
            sayer(
                "Opened a copy of the file (it is not on this computer's disk); changes made in the other app stay in that copy.",
                "info",
            );
        }
        const error = await modules.shell.openPath(target);
        if (error) {
            services.logService.warn(
                `The system could not open the file: ${error}`,
                "EvoLibrary",
            );
            sayer("The system has no app to open this file.");
        }
    } catch (e) {
        services.logService.error(
            "Could not open the file in another app",
            "EvoLibrary",
            e,
        );
        sayer("Could not open the file.");
    }
}
