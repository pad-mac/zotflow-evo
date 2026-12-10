/**
 * ZotFlow Evo (fork): settings stored by an earlier build of the fork, brought
 * up to date when they are loaded. See FORK.md.
 */
import {
    DEFAULT_DROP_LINK_TEMPLATE,
    DEFAULT_SETTINGS,
    PREVIOUS_DROP_LINK_TEMPLATES,
} from "settings/types";

import { normalizeListCallouts } from "utils/evo-list-callouts";
import {
    DEFAULT_ATTACH_FILENAME,
    DEFAULT_COLLECTION_COLUMNS,
    PREVIOUS_ATTACH_FILENAMES,
} from "utils/evo-library-model";

/** The collection tab's columns until beta.9 (no annotation count). */
const PREVIOUS_COLLECTION_COLUMNS = ["title", "creator", "year", "attachment"];

import type { ZotFlowSettings } from "settings/types";

/**
 * Change `settings` in place where an earlier default was stored. Settings
 * are saved whole, so a default that was never touched is in data.json like
 * any other value; it is recognised by being exactly an earlier default.
 */
export function upgradeEvoSettings(settings: ZotFlowSettings): void {
    // Beta.32: list callouts. Never saved: the defaults, with the colour
    // names the notes' tags already use; saved: made whole (and a copy, so
    // that an edit never changes the defaults).
    const callouts = settings.evoListCallouts;
    settings.evoListCallouts = normalizeListCallouts(
        callouts === DEFAULT_SETTINGS.evoListCallouts ? null : callouts,
        settings.evoAnnotationTagNames ?? {},
    );
    if (PREVIOUS_DROP_LINK_TEMPLATES.includes(settings.evoDropLinkTemplate)) {
        settings.evoDropLinkTemplate = DEFAULT_DROP_LINK_TEMPLATE;
    }
    if (PREVIOUS_ATTACH_FILENAMES.includes(settings.evoAttachFilename)) {
        settings.evoAttachFilename = DEFAULT_ATTACH_FILENAME;
    }
    const columns = settings.evoCollectionColumns;
    if (
        Array.isArray(columns) &&
        columns.join() === PREVIOUS_COLLECTION_COLUMNS.join()
    ) {
        settings.evoCollectionColumns = [...DEFAULT_COLLECTION_COLUMNS];
    }
    // Beta.17: Chicago author-date (it comes with the plugin) instead of
    // upstream's APA, once.
    if (!settings.evoChicagoDefault) {
        if (settings.cslDefaultStyleId === "apa")
            settings.cslDefaultStyleId = "chicago-author-date";
        settings.evoChicagoDefault = true;
    }
    // Until beta.9 one page filter for all PDFs; now one per PDF.
    delete (settings as unknown as Record<string, unknown>).readerPdfFilter;
    // Until beta.32 text before and after a dropped highlight or comment, per
    // colour; the list callouts' syntax took its place.
    delete (settings as unknown as Record<string, unknown>).evoHighlightDrop;
    delete (settings as unknown as Record<string, unknown>).evoCommentDrop;
    // Until beta.41 the sidebar tree sorted collections by name and could
    // open items on a single click; since beta.42 it keeps the library
    // browser's order, and a double click opens an item's PDF.
    delete (settings as unknown as Record<string, unknown>).treeCollectionSort;
    delete (settings as unknown as Record<string, unknown>).treeSingleClickOpen;
}
