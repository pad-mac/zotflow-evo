/**
 * ZotFlow Evo: Obsidian's Back and Forward on a reader go through the
 * reader's own jumps first (an annotation clicked in the strip, a link, the
 * outline), the way a browser goes back through links within a page before
 * it goes to the page before. Once the reader has nowhere left to go,
 * Obsidian's history of the tab carries on as usual.
 *
 * Obsidian sends every Back and Forward of a tab (the arrows in its header,
 * the "Navigate back"/"Navigate forward" commands, the mouse's back and
 * forward buttons, a swipe) through the tab's `history.go()`, which is not
 * in its API; when it is not there, nothing is changed.
 */
import { around } from "monkey-around";

/** The part of a tab's (internal) history used here. */
export interface LeafHistory {
    go(steps: number): Promise<void>;
}

/** A view's header arrows (internal): enabled while there is somewhere to go. */
export interface NavButtons {
    updateNavButtons?: () => void;
    backButtonEl?: HTMLElement | null;
    forwardButtonEl?: HTMLElement | null;
}

export function historyOf(leaf: unknown): LeafHistory | null {
    const history = (leaf as { history?: Partial<LeafHistory> } | null)
        ?.history;
    return history && typeof history.go === "function"
        ? (history as LeafHistory)
        : null;
}

/**
 * Let `step` take one step back (-1) or forward (1) first while `active()`
 * (the reader is what the tab shows); it says whether it went. Steps of more
 * than one (picked from the arrows' menu) are Obsidian's. Returns the undo.
 */
export function readerStepsFirst(
    history: LeafHistory,
    active: () => boolean,
    step: (dir: -1 | 1) => Promise<boolean>,
): () => void {
    return around(history, {
        go: (original) =>
            async function (this: LeafHistory, steps: number) {
                if ((steps === -1 || steps === 1) && active()) {
                    let went = false;
                    try {
                        went = await step(steps);
                    } catch {
                        // The reader could not: Obsidian's history instead.
                    }
                    if (went) return;
                }
                return original.call(this, steps);
            },
    });
}

/**
 * Keep the header's arrows enabled while the reader can go that way, also
 * when Obsidian's own history is empty (it disables them by that alone).
 * Returns the undo; `refresh` applies a change of `can()` at once.
 */
export function readerNavButtons(
    view: NavButtons,
    can: () => { back: boolean; forward: boolean },
): { undo: () => void; refresh: () => void } {
    const mark = () => {
        const { back, forward } = can();
        if (back && view.backButtonEl) view.backButtonEl.ariaDisabled = "false";
        if (forward && view.forwardButtonEl)
            view.forwardButtonEl.ariaDisabled = "false";
    };
    if (typeof view.updateNavButtons !== "function") {
        return { undo: () => {}, refresh: mark };
    }
    const undo = around(view as Required<Pick<NavButtons, "updateNavButtons">>, {
        updateNavButtons: (original) =>
            function (this: NavButtons) {
                original.call(this);
                mark();
            },
    });
    return {
        undo,
        refresh: () => view.updateNavButtons?.(),
    };
}
