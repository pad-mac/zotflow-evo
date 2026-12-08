/**
 * ZotFlow Evo: `ui/reader/reader-history.ts` — Obsidian's Back and Forward
 * on a reader step through the reader's own jumps first, then through the
 * tab's history.
 */
import { describe, expect, it, vi } from "vitest";

import {
    historyOf,
    readerNavButtons,
    readerStepsFirst,
} from "ui/reader/reader-history";
import type { LeafHistory, NavButtons } from "ui/reader/reader-history";

function fakeHistory() {
    const calls: number[] = [];
    const history: LeafHistory = {
        go: async (steps: number) => {
            calls.push(steps);
        },
    };
    return { history, calls };
}

describe("readerStepsFirst", () => {
    it("lets the reader take a step it can take", async () => {
        const { history, calls } = fakeHistory();
        const step = vi.fn(async () => true);
        readerStepsFirst(history, () => true, step);
        await history.go(-1);
        await history.go(1);
        expect(step.mock.calls).toEqual([[-1], [1]]);
        expect(calls).toEqual([]);
    });

    it("goes on to Obsidian's history when the reader has nowhere to go", async () => {
        const { history, calls } = fakeHistory();
        readerStepsFirst(history, () => true, async () => false);
        await history.go(-1);
        expect(calls).toEqual([-1]);
    });

    it("goes on to Obsidian's history when the reader fails", async () => {
        const { history, calls } = fakeHistory();
        readerStepsFirst(history, () => true, async () => {
            throw new Error("gone");
        });
        await history.go(1);
        expect(calls).toEqual([1]);
    });

    it("leaves other views of the tab and longer steps to Obsidian", async () => {
        const { history, calls } = fakeHistory();
        const step = vi.fn(async () => true);
        let active = false;
        readerStepsFirst(history, () => active, step);
        await history.go(-1);
        active = true;
        await history.go(-3);
        expect(step).not.toHaveBeenCalled();
        expect(calls).toEqual([-1, -3]);
    });

    it("is undone when the view closes", async () => {
        const { history, calls } = fakeHistory();
        const step = vi.fn(async () => true);
        const undo = readerStepsFirst(history, () => true, step);
        undo();
        await history.go(-1);
        expect(step).not.toHaveBeenCalled();
        expect(calls).toEqual([-1]);
    });
});

describe("historyOf", () => {
    it("finds a tab's history only where it has go()", () => {
        const { history } = fakeHistory();
        expect(historyOf({ history })).toBe(history);
        expect(historyOf({ history: {} })).toBeNull();
        expect(historyOf({})).toBeNull();
        expect(historyOf(null)).toBeNull();
    });
});

describe("readerNavButtons", () => {
    function fakeView(): NavButtons & { back: { ariaDisabled: string | null }; forward: { ariaDisabled: string | null } } {
        const back = { ariaDisabled: null as string | null };
        const forward = { ariaDisabled: null as string | null };
        return {
            back,
            forward,
            backButtonEl: back as unknown as HTMLElement,
            forwardButtonEl: forward as unknown as HTMLElement,
            // Obsidian's: disabled by its own (here empty) history alone.
            updateNavButtons() {
                back.ariaDisabled = "true";
                forward.ariaDisabled = "true";
            },
        };
    }

    it("keeps an arrow enabled while the reader can go that way", () => {
        const view = fakeView();
        const can = { back: true, forward: false };
        const nav = readerNavButtons(view, () => can);
        view.updateNavButtons!();
        expect(view.back.ariaDisabled).toBe("false");
        expect(view.forward.ariaDisabled).toBe("true");
        can.back = false;
        can.forward = true;
        nav.refresh();
        expect(view.back.ariaDisabled).toBe("true");
        expect(view.forward.ariaDisabled).toBe("false");
        nav.undo();
        view.updateNavButtons!();
        expect(view.forward.ariaDisabled).toBe("true");
    });
});
