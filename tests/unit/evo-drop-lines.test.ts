import { describe, expect, it } from "vitest";

import { placeDrop } from "utils/evo-drop-lines";

import type { DropMode } from "utils/evo-drop-lines";

/**
 * The note after a drop at `|`, with `^` where the cursor goes.
 */
function drop(note: string, items: string[], mode: DropMode = "list"): string {
    const at = note.indexOf("|");
    const doc = note.slice(0, at) + note.slice(at + 1);
    const lines = doc.split("\n");
    const before = doc.slice(0, at).split("\n");
    const line = before.length - 1;
    const ch = (before[line] ?? "").length;
    const placed = placeDrop(lines, line, ch, items, mode);
    if (!placed) return doc;
    const offset = (pos: { line: number; ch: number }) =>
        lines.slice(0, pos.line).reduce((n, l) => n + l.length + 1, 0) + pos.ch;
    const from = offset(placed.from);
    const to = offset(placed.to);
    const text =
        placed.text.slice(0, placed.end) + "^" + placed.text.slice(placed.end);
    return doc.slice(0, from) + text + doc.slice(to);
}

describe("a drop never splits a line (beta.41)", () => {
    it("inside a paragraph: below it", () => {
        expect(drop("Some te|xt here.", ["x"])).toBe("Some text here.\n- x^");
    });

    it("at the end of a line: below it", () => {
        expect(drop("Some text.|\nMore.", ["x"])).toBe(
            "Some text.\nMore.\n- x^",
        );
    });

    it("below the whole paragraph, not between its lines", () => {
        expect(drop("one|\ntwo\nthree\n\nnext", ["x"])).toBe(
            "one\ntwo\nthree\n- x^\n\nnext",
        );
    });

    it("at the start of a paragraph: above it, with a blank line so it does not run on", () => {
        expect(drop("first\n\n|second", ["x"])).toBe("first\n\n- x^\n\nsecond");
        expect(drop("|Only", ["x"])).toBe("- x^\n\nOnly");
    });

    it("at the start of a line inside a paragraph: below the paragraph", () => {
        expect(drop("one\n|two", ["x"])).toBe("one\ntwo\n- x^");
    });

    it("on a heading: below it; at its start: above it", () => {
        expect(drop("# Ti|tle\ntext", ["x"])).toBe("# Title\n- x^\n\ntext");
        expect(drop("|# Title", ["x"])).toBe("- x^\n# Title");
    });

    it("the line after a heading starts a block", () => {
        expect(drop("# Title\n|text", ["x"])).toBe("# Title\n- x^\n\ntext");
    });

    it("several: one item per line", () => {
        expect(drop("te|xt", ["a", "b"])).toBe("text\n- a\n- b^");
    });

    it("nothing to drop: nothing", () => {
        expect(drop("te|xt", ["", "  "])).toBe("text");
    });
});

describe("on an empty line or an empty list item: there", () => {
    it("an empty line", () => {
        expect(drop("a\n\n|\n\nb", ["x"])).toBe("a\n\n- x^\n\nb");
    });

    it("an empty line right above text: a blank line keeps the text out of the item", () => {
        expect(drop("a\n|\nb", ["x"])).toBe("a\n- x^\n\nb");
    });

    it("an indented empty line keeps its indent for every item", () => {
        expect(drop("  |", ["a", "b"])).toBe("  - a\n  - b^");
    });

    it("an empty list item or task, with and without its space", () => {
        expect(drop("- |", ["x"])).toBe("- x^");
        expect(drop("- [ ] |", ["x", "y"])).toBe("- [ ] x\n- y^");
        expect(drop("3. |", ["x"])).toBe("3. x^");
        expect(drop("-|", ["x"])).toBe("- x^");
    });
});

describe("in a list", () => {
    it("on an item with text: a new item below it, at its level", () => {
        expect(drop("- one|\n- two", ["x"])).toBe("- one\n- x^\n- two");
        expect(drop("\t- te|xt", ["a", "b"])).toBe("\t- text\n\t- a\n\t- b^");
    });

    it("below the item's sub-items, which stay its own", () => {
        expect(drop("- par|ent\n  - child\n- next", ["x"])).toBe(
            "- parent\n  - child\n- x^\n- next",
        );
    });

    it("at the start of an item: above it", () => {
        expect(drop("- one\n|- two", ["x"])).toBe("- one\n- x^\n- two");
        expect(drop("- one\n- |two", ["x"])).toBe("- one\n- x^\n- two");
    });

    it("a task stays a task; the new items are plain", () => {
        expect(drop("- [x] done|", ["x"])).toBe("- [x] done\n- x^");
    });
});

describe("in a quote or a callout: it stays in it", () => {
    it("below a quoted line, with the quote's prefix", () => {
        expect(drop("> quo|te\n> more\n\nafter", ["x"])).toBe(
            "> quote\n> more\n> - x^\n\nafter",
        );
    });

    it("below a callout's title", () => {
        expect(drop("> [!note] Ti|tle\n> body", ["x"])).toBe(
            "> [!note] Title\n> - x^\n>\n> body",
        );
    });

    it("an empty quote line", () => {
        expect(drop("> a\n>|\n> b", ["x"])).toBe("> a\n> - x^\n>\n> b");
    });

    it("a list in a quote", () => {
        expect(drop("> - one|\n> - two", ["x"])).toBe(
            "> - one\n> - x^\n> - two",
        );
    });
});

describe("a dropped comment of several lines", () => {
    it("its other lines are indented under its item", () => {
        expect(drop("te|xt", ["first\nsecond\n\nthird"])).toBe(
            "text\n- first\n  second\n\n  third^",
        );
    });

    it("in a callout, with the prefix", () => {
        expect(drop("> te|xt", ["first\n\nsecond"])).toBe(
            "> text\n> - first\n>\n>   second^",
        );
    });
});

describe("never into the note's properties", () => {
    it("after them", () => {
        expect(drop("---\nta|gs: a\n---\nText", ["x"])).toBe(
            "---\ntags: a\n---\n- x^\n\nText",
        );
        expect(drop("---\na: 1\n--|-\nText", ["x"])).toBe(
            "---\na: 1\n---\n- x^\n\nText",
        );
        expect(drop("|---\na: 1\n---\n\nText", ["x"])).toBe(
            "---\na: 1\n---\n- x^\n\nText",
        );
    });

    it("a note of properties only", () => {
        expect(drop("---\na: |1\n---", ["x"])).toBe("---\na: 1\n---\n- x^");
    });
});

describe("plain blocks (the local reader)", () => {
    it("each a paragraph of its own, with blank lines around", () => {
        expect(drop("te|xt\nmore", ["![[n#^a]]", "![[n#^b]]"], "plain")).toBe(
            "text\nmore\n\n![[n#^a]]\n\n![[n#^b]]^",
        );
        expect(drop("a\n|\nb", ["c"], "plain")).toBe("a\n\nc^\n\nb");
    });

    it("on an empty list item: below it", () => {
        expect(drop("- one\n- |", ["c"], "plain")).toBe("- one\n- \n\nc^");
    });

    it("below a list, not into it", () => {
        expect(drop("- one|\n- two", ["c"], "plain")).toBe(
            "- one\n\nc^\n\n- two",
        );
    });
});
