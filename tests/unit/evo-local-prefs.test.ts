/**
 * ZotFlow Evo (beta.39): authors after highlights in the note strip, a
 * choice kept for this vault on this device (Obsidian's local storage), not
 * in data.json; it reaches every reader with the strip's settings.
 */
import { describe, expect, test, vi } from "vitest";

const { store, app } = vi.hoisted(() => {
    const store = new Map<string, unknown>();
    const app = {
        loadLocalStorage: (key: string) => store.get(key) ?? null,
        saveLocalStorage: (key: string, value: unknown) => {
            if (value === null) store.delete(key);
            else store.set(key, value);
        },
    };
    return { store, app };
});

vi.mock("services/services", () => ({
    services: {
        app,
        settings: {
            readerNoteStripVisible: true,
            readerNoteStripList: false,
            readerNoteStripWidth: 300,
            readerNoteStripHighlights: true,
            readerNoteStripQuotes: false,
            readerNoteStripHighlightOpacity: 1,
            readerNoteStripSpacing: 12,
            readerSelectionToolToggle: false,
            readerNoteStripFontSize: 14,
        },
    },
}));
vi.mock("bridge", () => ({ workerBridge: {} }));
vi.mock("ui/evo-library/actions", () => ({ revealInLibrary: vi.fn() }));
vi.mock("ui/evo-person", () => ({ openPersonNote: vi.fn() }));
vi.mock("ui/reader/reader-history", () => ({
    historyOf: vi.fn(),
    readerNavButtons: vi.fn(),
    readerStepsFirst: vi.fn(),
}));

import {
    setStripHighlightAuthors,
    STRIP_HIGHLIGHT_AUTHORS_KEY,
    stripHighlightAuthors,
} from "utils/evo-local-prefs";
import { stripOnlyChromeOptions } from "ui/reader/chrome";
import { DEFAULT_SETTINGS } from "settings/types";

describe("authors after highlights (per vault, on this device)", () => {
    test("off unless set; on and off again, the key taken out", () => {
        store.clear();
        expect(stripHighlightAuthors(app)).toBe(false);
        setStripHighlightAuthors(app, true);
        expect(store.get(STRIP_HIGHLIGHT_AUTHORS_KEY)).toBe("1");
        expect(stripHighlightAuthors(app)).toBe(true);
        setStripHighlightAuthors(app, false);
        expect(store.has(STRIP_HIGHLIGHT_AUTHORS_KEY)).toBe(false);
        expect(stripHighlightAuthors(app)).toBe(false);
    });

    test("a stored number 1 counts; anything else is off; a failing store is off", () => {
        store.clear();
        store.set(STRIP_HIGHLIGHT_AUTHORS_KEY, 1);
        expect(stripHighlightAuthors(app)).toBe(true);
        store.set(STRIP_HIGHLIGHT_AUTHORS_KEY, "true");
        expect(stripHighlightAuthors(app)).toBe(false);
        expect(
            stripHighlightAuthors({
                loadLocalStorage: () => {
                    throw new Error("no storage");
                },
            }),
        ).toBe(false);
    });

    test("not a setting in data.json", () => {
        const keys = Object.keys(DEFAULT_SETTINGS).join(" ");
        expect(keys).not.toMatch(/highlightauthor|authorsonhighlight/i);
    });

    test("the strip's settings carry it, read afresh each time", () => {
        store.clear();
        expect(
            stripOnlyChromeOptions().noteStrip?.appearance?.authorsOnHighlights,
        ).toBe(false);
        setStripHighlightAuthors(app, true);
        expect(
            stripOnlyChromeOptions().noteStrip?.appearance?.authorsOnHighlights,
        ).toBe(true);
    });
});
