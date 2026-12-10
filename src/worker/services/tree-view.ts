/**
 * The search of the sidebar's library tree. ZotFlow Evo (beta.42): the
 * sidebar is drawn from the library browser's data (collections from
 * `EvoLibraryService.getCollectionTree()`, items listed per collection as
 * it is opened), so this service keeps only the search: an index of every
 * item of the active libraries (top-level items, and their attachments and
 * notes, which find their parent), and a search that answers with the
 * matching top-level items as rows, best first. See FORK.md.
 */
import { db, getCombinations } from "db/db";
import { yearOfDate } from "./search-matcher";
import { getField } from "utils/zotero-fields";
import { Zotero_Item_Types } from "types/zotero-item-const";
import { ZotFlowError, ZotFlowErrorCode } from "utils/error";

import type { AnyIDBZoteroItem } from "types/db-schema";
import type { ZotFlowSettings } from "settings/types";
import type { IParentProxy } from "bridge/types";
import type { LibraryService } from "./library";
import type { SearchMatcher, SearchableRecord } from "./search-matcher";
import type { DisplayTitleService } from "./display-title";
import type { EvoLibraryService } from "./evo-library";
import type { EvoItemRow } from "utils/evo-library-model";

/** A search of the sidebar: the matching items (top-level, best first) and the words to highlight. */
export type TreeSearchResult = {
    rows: EvoItemRow[];
    freeTokens: string[];
};

/** A record of the index, and the top-level item it stands for. */
type IndexEntry = SearchableRecord & { libraryID: number; top: string };

export class TreeViewService {
    /** Search records by "libraryID:key", built on the first search after a change. */
    private searchIndex: Map<string, IndexEntry> | null = null;

    constructor(
        private settings: ZotFlowSettings,
        private parentHost: IParentProxy,
        private library: LibraryService,
        private matcher: SearchMatcher,
        private displayTitle: DisplayTitleService,
        private evoLibrary: EvoLibraryService,
    ) {
        // Items answer to their display title too; rebuild on a new template.
        this.displayTitle.onChange(() => {
            this.searchIndex = null;
        });
    }

    public updateSettings(settings: ZotFlowSettings) {
        this.settings = settings;
    }

    /** Forget the index: the library changed. The next search builds it anew. */
    public refreshTree() {
        this.searchIndex = null;
    }

    /**
     * The top-level items matching a query, best first: fuzzy free text on
     * the title (and display title), creators, tags and year, plus the
     * `collection:` / `tag:` / `creator:` / `type:` / `year:` / `library:`
     * filters. An attachment or note that matches finds its parent item.
     */
    public async searchTree(rawQuery: string): Promise<TreeSearchResult> {
        const parsed = this.matcher.parse(rawQuery);
        if (!parsed.free && parsed.filters.length === 0) {
            return { rows: [], freeTokens: parsed.freeTokens };
        }
        const index = this.searchIndex ?? (await this.buildIndex());
        const matched = this.matcher.matchAndRank(parsed, [...index.values()]);
        const seen = new Set<string>();
        const refs: { libraryID: number; key: string }[] = [];
        for (const record of matched) {
            const entry = index.get(record.id);
            if (!entry) continue;
            const id = `${entry.libraryID}:${entry.top}`;
            if (seen.has(id)) continue;
            seen.add(id);
            refs.push({ libraryID: entry.libraryID, key: entry.top });
        }
        return {
            rows: await this.evoLibrary.rowsFor(refs),
            freeTokens: parsed.freeTokens,
        };
    }

    private async buildIndex(): Promise<Map<string, IndexEntry>> {
        try {
            const ids = await this.library.getActiveLibraryIDs();
            const notesAccess = new Map<number, boolean>();
            for (const id of ids)
                notesAccess.set(id, await this.library.hasNotesAccess(id));
            const types = Zotero_Item_Types.filter((t) => t !== "annotation");
            const [libraries, collections, items] = await Promise.all([
                db.libraries.where("id").anyOf(ids).toArray(),
                db.collections
                    .where(["libraryID", "trashed"])
                    .anyOf(getCombinations([ids, [0]]))
                    .toArray(),
                db.items
                    .where(["libraryID", "itemType", "trashed"])
                    .anyOf(getCombinations([ids, types, [0]]))
                    .toArray(),
            ]);
            const libraryName = new Map(
                libraries.map((l) => [
                    l.id,
                    l.type === "user" ? "My Library" : l.name,
                ]),
            );
            const collectionName = new Map(
                collections.map((c) => [`${c.libraryID}:${c.key}`, c.name]),
            );
            const index = new Map<string, IndexEntry>();
            const add = (item: AnyIDBZoteroItem, top: string) => {
                const names = this.displayTitle.searchNames(item);
                const child = !!item.parentItem;
                index.set(`${item.libraryID}:${item.key}`, {
                    id: `${item.libraryID}:${item.key}`,
                    libraryID: item.libraryID,
                    top,
                    ...names,
                    // Children are named "Untitled" when empty.
                    name: child ? names.name || "Untitled" : names.name,
                    itemType: item.itemType,
                    tags: item.searchTags,
                    libraryName: libraryName.get(item.libraryID),
                    ...(child
                        ? {}
                        : {
                              creators: item.searchCreators,
                              year: yearOfDate(getField(item.raw.data, "date")),
                              collections: (item.collections ?? []).map(
                                  (k) =>
                                      collectionName.get(
                                          `${item.libraryID}:${k}`,
                                      ) ?? "",
                              ),
                          }),
                });
            };
            const topKeys = new Set(
                items
                    .filter((i) => !i.parentItem)
                    .map((i) => `${i.libraryID}:${i.key}`),
            );
            for (const item of items) {
                if (
                    item.itemType === "note" &&
                    !notesAccess.get(item.libraryID)
                )
                    continue;
                if (!item.parentItem) add(item, item.key);
                // A child of an item that is shown (not one in the trash).
                else if (topKeys.has(`${item.libraryID}:${item.parentItem}`))
                    add(item, item.parentItem);
            }
            this.searchIndex = index;
            return index;
        } catch (e) {
            throw ZotFlowError.wrap(
                e,
                ZotFlowErrorCode.PARSE_ERROR,
                "TreeViewService",
                "Failed to build the library search",
            );
        }
    }
}
