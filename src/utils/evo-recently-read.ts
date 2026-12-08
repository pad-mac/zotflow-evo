/**
 * ZotFlow Evo (fork): Zotero's "Recently Read" (Zotero 8,
 * `Zotero.Items.getLastRead`). An attachment's last read is Zotero's
 * `lastRead` (seconds; synced in My Library) or, later, when it was last
 * opened here (`lastAccessedAt`). What shows: the top-level items (the
 * parent, or a standalone attachment) with an attachment read within two
 * weeks of the latest read — the latest of the library, or of all
 * libraries for the global list. Pure; see FORK.md.
 */

/** Zotero's window: two weeks before the latest read. */
export const RECENT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/** The fields of an attachment row that say when it was read. */
export interface ReadSource {
    lastAccessedAt?: string;
    raw?: { data?: unknown };
}

/** When an attachment was last read, in ms since the epoch; 0: never. */
export function lastReadOf(item: ReadSource): number {
    const data = item.raw?.data as { lastRead?: unknown } | undefined;
    const zotero = Number(data?.lastRead);
    const fromZotero =
        Number.isFinite(zotero) && zotero > 0 ? zotero * 1000 : 0;
    const opened = item.lastAccessedAt ? Date.parse(item.lastAccessedAt) : NaN;
    return Math.max(fromZotero, Number.isFinite(opened) ? opened : 0);
}

/** One read attachment, with the key of the item it is listed under. */
export interface ReadEntry {
    libraryID: number;
    /** The parent's key, or the attachment's own when it has none. */
    topKey: string;
    at: number;
}

/** The cutoff for these reads: two weeks before the latest; null: none read. */
export function readCutoff(entries: readonly ReadEntry[]): number | null {
    let max = 0;
    for (const e of entries) if (e.at > max) max = e.at;
    return max > 0 ? max - RECENT_WINDOW_MS : null;
}

/**
 * The items read since `cutoff`, with the time of their latest read, by
 * `libraryID:topKey`.
 */
export function recentItems(
    entries: readonly ReadEntry[],
    cutoff: number,
): Map<string, { libraryID: number; key: string; at: number }> {
    const out = new Map<string, { libraryID: number; key: string; at: number }>();
    for (const e of entries) {
        if (e.at <= 0 || e.at < cutoff) continue;
        const id = `${e.libraryID}:${e.topKey}`;
        const seen = out.get(id);
        if (!seen || seen.at < e.at)
            out.set(id, { libraryID: e.libraryID, key: e.topKey, at: e.at });
    }
    return out;
}
