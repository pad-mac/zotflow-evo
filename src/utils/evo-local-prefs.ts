/**
 * ZotFlow Evo (fork): choices kept for this vault on this device only, not
 * in data.json (which goes wherever the vault syncs). Obsidian's local
 * storage for this vault (`App.loadLocalStorage`), like the folder paths in
 * `utils/device-paths.ts`. See FORK.md.
 */

import { EventBus } from "services/event-bus";

import type { LocalStore } from "utils/device-paths";

/** Fired when a choice here is changed (the panes draw names anew). */
export const localPrefsChanged = new EventBus<[]>();

/** Authors after highlights in the note strip (after comments: always). */
export const STRIP_HIGHLIGHT_AUTHORS_KEY = "zotflow-evo-strip-highlight-authors";

/** Whether the note strip shows who made a highlight (group libraries). Off unless set. */
export function stripHighlightAuthors(store: Pick<LocalStore, "loadLocalStorage">): boolean {
    try {
        return String(store.loadLocalStorage(STRIP_HIGHLIGHT_AUTHORS_KEY)) === "1";
    } catch {
        return false;
    }
}

/** Turn the authors after highlights on or off, for this vault on this device. */
export function setStripHighlightAuthors(
    store: Pick<LocalStore, "saveLocalStorage">,
    on: boolean,
) {
    // null takes the key out: off is the default.
    store.saveLocalStorage(STRIP_HIGHLIGHT_AUTHORS_KEY, on ? "1" : null);
    localPrefsChanged.emit();
}
