/**
 * ZotFlow Evo (fork): settings stored by an earlier build are brought up to
 * date when they are loaded.
 */
import { describe, expect, it } from "vitest";

import { upgradeEvoSettings } from "settings/evo-upgrade";
import {
    DEFAULT_DROP_LINK_TEMPLATE,
    DEFAULT_SETTINGS,
    PREVIOUS_DROP_LINK_TEMPLATES,
} from "settings/types";

import type { ZotFlowSettings } from "settings/types";

const settings = (patch: Partial<ZotFlowSettings>): ZotFlowSettings => ({
    ...DEFAULT_SETTINGS,
    ...patch,
});

describe("upgradeEvoSettings", () => {
    it("replaces an earlier default reference template that was stored untouched", () => {
        expect(PREVIOUS_DROP_LINK_TEMPLATES.length).toBeGreaterThan(0);
        for (const previous of PREVIOUS_DROP_LINK_TEMPLATES) {
            const s = settings({ evoDropLinkTemplate: previous });
            upgradeEvoSettings(s);
            expect(s.evoDropLinkTemplate).toBe(DEFAULT_DROP_LINK_TEMPLATE);
        }
    });

    it("leaves a template the user wrote alone, also an empty one", () => {
        for (const own of ["", "[{{ page }}]({{ link }})", PREVIOUS_DROP_LINK_TEMPLATES[0] + " "]) {
            const s = settings({ evoDropLinkTemplate: own });
            upgradeEvoSettings(s);
            expect(s.evoDropLinkTemplate).toBe(own);
        }
    });

    it("the current default is not listed as an earlier one", () => {
        expect(PREVIOUS_DROP_LINK_TEMPLATES).not.toContain(DEFAULT_DROP_LINK_TEMPLATE);
        const s = settings({});
        upgradeEvoSettings(s);
        expect(s.evoDropLinkTemplate).toBe(DEFAULT_DROP_LINK_TEMPLATE);
    });

    it("the collection tab's columns of beta.9 get the annotation count; own choices stay", () => {
        const old = settings({
            evoCollectionColumns: ["title", "creator", "year", "attachment"],
        });
        upgradeEvoSettings(old);
        expect(old.evoCollectionColumns).toContain("annotations");
        const own = settings({ evoCollectionColumns: ["title", "year"] });
        upgradeEvoSettings(own);
        expect(own.evoCollectionColumns).toEqual(["title", "year"]);
    });

    it("the one page filter for all PDFs (until beta.9) is dropped", () => {
        const s = settings({});
        (s as unknown as Record<string, unknown>).readerPdfFilter = {
            contrast: 2,
        };
        upgradeEvoSettings(s);
        expect("readerPdfFilter" in s).toBe(false);
        expect(s.readerPdfFilters).toEqual({});
    });

    it("the text before and after dropped highlights and comments (until beta.32) is dropped", () => {
        const s = settings({});
        const stored = s as unknown as Record<string, unknown>;
        stored.evoHighlightDrop = { "#5fb236": { before: "$ ", after: "" } };
        stored.evoCommentDrop = { "#a28ae5": { before: "", after: " !" } };
        upgradeEvoSettings(s);
        expect("evoHighlightDrop" in s).toBe(false);
        expect("evoCommentDrop" in s).toBe(false);
    });

    it("the sidebar's collection sort and single-click opening (until beta.41) are dropped", () => {
        const s = settings({});
        const stored = s as unknown as Record<string, unknown>;
        stored.treeCollectionSort = "name-desc";
        stored.treeSingleClickOpen = true;
        upgradeEvoSettings(s);
        expect("treeCollectionSort" in s).toBe(false);
        expect("treeSingleClickOpen" in s).toBe(false);
        expect(s.treeItemSort).toBe(DEFAULT_SETTINGS.treeItemSort);
    });

    it("Chicago author-date instead of APA, once; another style chosen stays", () => {
        expect(DEFAULT_SETTINGS.cslDefaultStyleId).toBe("chicago-author-date");
        const apa = settings({ cslDefaultStyleId: "apa", evoChicagoDefault: false });
        upgradeEvoSettings(apa);
        expect(apa.cslDefaultStyleId).toBe("chicago-author-date");
        expect(apa.evoChicagoDefault).toBe(true);
        // APA chosen again afterwards: kept.
        apa.cslDefaultStyleId = "apa";
        upgradeEvoSettings(apa);
        expect(apa.cslDefaultStyleId).toBe("apa");
        const ieee = settings({ cslDefaultStyleId: "ieee", evoChicagoDefault: false });
        upgradeEvoSettings(ieee);
        expect(ieee.cslDefaultStyleId).toBe("ieee");
    });
});
