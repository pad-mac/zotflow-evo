/**
 * ZotFlow Evo: the list callouts of annotations (utils/evo-list-callouts.ts)
 * and the patterns the ported renderers take from them
 * (ui/editor/list-callouts/model.ts).
 */
import { describe, expect, it } from "vitest";

import { CalloutPatterns } from "ui/editor/list-callouts/model";
import {
    asListItems,
    CALLOUT_COLORS,
    calloutSyntax,
    calloutsOf,
    COMMENT_ICON,
    defaultListCallouts,
    hexToRgb,
    HIGHLIGHT_ICON,
    normalizeListCallouts,
    rgbToHex,
    withoutListMarker,
} from "utils/evo-list-callouts";

describe("the defaults", () => {
    const d = defaultListCallouts();

    it("on; a highlight and a comment of every colour, with the notes' tag and its icon", () => {
        expect(d.enabled).toBe(true);
        for (const hex of CALLOUT_COLORS) {
            expect(d.highlight[hex]?.syntax).toMatch(/^#hl\//);
            expect(d.highlight[hex]?.icon).toBe(HIGHLIGHT_ICON);
            expect(d.comment[hex]?.syntax).toMatch(/^#cm\//);
            expect(d.comment[hex]?.icon).toBe(COMMENT_ICON);
        }
        expect(d.highlight.ff6666?.syntax).toBe("#hl/red");
        expect(d.comment["2ea8e5"]?.syntax).toBe("#cm/blue");
    });

    it("each its colour, but yellow a grey and grey a darker one", () => {
        expect(d.highlight.ff6666?.color).toBe("255, 102, 102");
        expect(d.comment["5fb236"]?.color).toBe("95, 178, 54");
        expect(d.highlight.ffd400?.color).toBe("158, 158, 158");
        expect(d.comment.ffd400?.color).toBe("158, 158, 158");
        expect(d.highlight.aaaaaa?.color).toBe("104, 104, 104");
        const lightness = (rgb: string) => rgb.split(",").reduce((n, v) => n + Number(v), 0);
        expect(lightness(d.highlight.aaaaaa!.color)).toBeLessThan(lightness(d.highlight.ffd400!.color));
    });

    it("renamed colours rename the tag", () => {
        expect(defaultListCallouts({ ffd400: "definition" }).highlight.ffd400?.syntax).toBe("#hl/definition");
    });
});

describe("stored settings made whole", () => {
    it("nothing stored: the defaults", () => {
        expect(normalizeListCallouts(undefined)).toEqual(defaultListCallouts());
        expect(normalizeListCallouts(null)).toEqual(defaultListCallouts());
    });

    it("keeps what was set (an empty syntax too), fills the rest, refuses a bad colour", () => {
        const n = normalizeListCallouts({
            enabled: false,
            highlight: {
                ff6666: { syntax: " #red ", icon: "", color: "1, 2, 3" },
                ffd400: { syntax: "", icon: "lucide-star", color: "not a colour" },
            },
        });
        expect(n.enabled).toBe(false);
        expect(n.hideBullets).toBe(false);
        expect(n.highlight.ff6666).toEqual({ syntax: "#red", icon: "", color: "1, 2, 3" });
        expect(n.highlight.ffd400).toEqual({ syntax: "", icon: "lucide-star", color: "158, 158, 158" });
        expect(n.highlight["5fb236"]).toEqual(defaultListCallouts().highlight["5fb236"]);
        expect(n.comment).toEqual(defaultListCallouts().comment);
    });
});

describe("the syntax of an annotation", () => {
    const d = defaultListCallouts();
    it("by kind and colour, with or without # and in any case", () => {
        expect(calloutSyntax(d, "highlight", "#FFD400")).toBe("#hl/yellow");
        expect(calloutSyntax(d, "comment", "a28ae5")).toBe("#cm/purple");
    });
    it("none for an unknown colour or without settings", () => {
        expect(calloutSyntax(d, "highlight", "#123456")).toBe("");
        expect(calloutSyntax(undefined, "highlight", "#ffd400")).toBe("");
        expect(calloutSyntax(d, "comment", undefined)).toBe("");
    });
});

describe("the callouts drawn", () => {
    it("one per row with a syntax; an empty syntax draws nothing", () => {
        const d = defaultListCallouts();
        expect(calloutsOf(d)).toHaveLength(16);
        d.comment.ff6666!.syntax = "";
        const callouts = calloutsOf(d);
        expect(callouts).toHaveLength(15);
        expect(callouts.find((c) => c.char === "#hl/red")).toEqual({
            char: "#hl/red",
            color: "255, 102, 102",
            icon: HIGHLIGHT_ICON,
        });
    });

    it("a repeated syntax once, the later row's", () => {
        const d = defaultListCallouts();
        d.comment.ffd400!.syntax = "#hl/yellow";
        d.comment.ffd400!.color = "1, 1, 1";
        const yellow = calloutsOf(d).filter((c) => c.char.toLowerCase() === "#hl/yellow");
        expect(yellow).toEqual([{ char: "#hl/yellow", color: "1, 1, 1", icon: COMMENT_ICON }]);
    });

    it("tags anywhere on the line; other syntax only at the start of an item", () => {
        const d = defaultListCallouts();
        d.highlight.ff6666!.syntax = "!";
        const config = new CalloutPatterns(calloutsOf(d), {
            hideBullets: false,
            colorNestedItems: false,
            tagCallouts: true,
            highlights: true,
            highlightRequiresSpace: true,
        }).editorConfig();
        expect(config.re?.exec("- ! text")?.[2]).toBe("!");
        expect(config.re?.exec("- [ ] ! text")?.[2]).toBe("!");
        expect(config.re?.exec("- #hl/yellow text")).toBeNull();
        expect(Object.keys(config.tags ?? {})).toContain("hl/yellow");
    });
});

describe("colours", () => {
    it("hex and r, g, b both ways", () => {
        expect(hexToRgb("#ff6666")).toBe("255, 102, 102");
        expect(hexToRgb("f00")).toBe("255, 0, 0");
        expect(rgbToHex("255, 102, 102")).toBe("#ff6666");
        expect(rgbToHex(hexToRgb("#2ea8e5"))).toBe("#2ea8e5");
    });
});

describe("dropped annotations as list items", () => {
    it("a list marker the text starts with goes (the drop makes the item)", () => {
        expect(withoutListMarker("- > quote")).toBe("> quote");
        expect(withoutListMarker("  1. [x] done")).toBe("done");
        expect(withoutListMarker("-not a marker")).toBe("-not a marker");
    });

    it("in a list item: where it was dropped, the others as items below at its indent", () => {
        expect(asListItems("\t- text", 7, ["a", "b"])).toEqual({ ch: 7, text: "a\n\t- b", end: 6 });
    });

    it("dropped on the marker or checkbox: after it", () => {
        expect(asListItems("- [ ] ", 1, ["a"])).toEqual({ ch: 6, text: "a", end: 1 });
        expect(asListItems("3. ", 0, ["a"])).toEqual({ ch: 3, text: "a", end: 1 });
    });

    it("on an empty line: one item per line", () => {
        expect(asListItems("", 0, ["a", "b"])).toEqual({ ch: 0, text: "- a\n- b", end: 7 });
    });

    it("on an indented empty line: each at that indent", () => {
        expect(asListItems("  ", 2, ["a", "b"])).toEqual({ ch: 2, text: "- a\n  - b", end: 9 });
    });

    it("inside a paragraph: on a line of its own, the rest of the paragraph after it", () => {
        expect(asListItems("ab", 1, ["x"])).toEqual({ ch: 1, text: "\n- x\n", end: 4 });
        expect(asListItems("ab", 2, ["x"])).toEqual({ ch: 2, text: "\n- x", end: 4 });
    });

    it("a heading or a quote is not a list", () => {
        expect(asListItems("# Title", 7, ["x"]).text).toBe("\n- x");
        expect(asListItems("> quote", 7, ["x"]).text).toBe("\n- x");
    });

    it("nothing to drop: nothing", () => {
        expect(asListItems("- a", 3, ["", ""])).toEqual({ ch: 3, text: "", end: 0 });
    });
});
