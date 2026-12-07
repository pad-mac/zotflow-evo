/**
 * ZotFlow Evo (fork): the bytes of Zotero image attachments as blob URLs,
 * for the item pane, the image tab and images in notes. A file is read from
 * wherever it is on this device (Zotero's storage folder, ZotFlow's cache,
 * else downloaded), by the worker (`AttachmentService.fileBlob`).
 *
 * URLs are kept per attachment while in use and revoked when released by
 * all of their users, and all of them when the plugin unloads
 * (`revokeImageUrls`).
 */

import { workerBridge } from "bridge";

interface Entry {
    url: Promise<string | null>;
    users: number;
    /** Set once the URL is made, to revoke it. */
    made?: string;
}

const entries = new Map<string, Entry>();

const id = (libraryID: number, key: string) => `${libraryID}:${key}`;

async function load(libraryID: number, key: string): Promise<string | null> {
    const blob = await workerBridge.attachment.fileBlob(libraryID, key);
    return blob ? URL.createObjectURL(blob) : null;
}

/**
 * A blob URL of an image attachment, null when there is no file. Call
 * `releaseImageUrl` with the same arguments when done with it.
 */
export function acquireImageUrl(
    libraryID: number,
    key: string,
): Promise<string | null> {
    const k = id(libraryID, key);
    let entry = entries.get(k);
    if (!entry) {
        const fresh: Entry = { users: 0, url: Promise.resolve(null) };
        fresh.url = load(libraryID, key).then(
            (url) => {
                if (url) fresh.made = url;
                // Released while loading: not kept.
                if (entries.get(k) !== fresh && url) URL.revokeObjectURL(url);
                return entries.get(k) === fresh ? url : null;
            },
            (e: unknown) => {
                // Not kept: the next use tries again (a download, say).
                if (entries.get(k) === fresh) entries.delete(k);
                throw e;
            },
        );
        entry = fresh;
        entries.set(k, entry);
    }
    entry.users += 1;
    return entry.url;
}

export function releaseImageUrl(libraryID: number, key: string): void {
    const k = id(libraryID, key);
    const entry = entries.get(k);
    if (!entry) return;
    entry.users -= 1;
    if (entry.users > 0) return;
    entries.delete(k);
    if (entry.made) URL.revokeObjectURL(entry.made);
}

/** Every URL made (plugin unload). */
export function revokeImageUrls(): void {
    for (const entry of entries.values()) {
        if (entry.made) URL.revokeObjectURL(entry.made);
    }
    entries.clear();
}
