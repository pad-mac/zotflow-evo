/**
 * A Zotero note's first line shown as its title, with a separator under it
 * (ui/note-editor/note-title-extension.ts).
 */
import { describe, expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import {
    noteTitleExtension,
    showsTitle,
} from "ui/note-editor/note-title-extension";

import type { DecorationSet } from "@codemirror/view";

/** Each decoration: where it is, and whether it is the title line or the separator. */
function decorations(state: EditorState): { at: number; kind: string }[] {
    const out: { at: number; kind: string }[] = [];
    for (const source of state.facet(EditorView.decorations)) {
        if (typeof source === "function") continue;
        const set: DecorationSet = source;
        set.between(0, state.doc.length, (from, _to, deco) => {
            const spec = deco.spec as { class?: string; block?: boolean };
            out.push({
                at: from,
                kind: spec.block ? "separator" : (spec.class ?? "?"),
            });
        });
    }
    return out;
}

function stateOf(doc: string) {
    return EditorState.create({ doc, extensions: [noteTitleExtension()] });
}

describe("the first line as the title", () => {
    test("the title line, and the separator at its end", () => {
        expect(decorations(stateOf("# Reading notes\n\nBody"))).toEqual([
            { at: 0, kind: "zotflow-note-title" },
            { at: 15, kind: "separator" },
        ]);
    });

    test("an empty note: its one line is the title to type", () => {
        expect(decorations(stateOf(""))).toEqual([
            { at: 0, kind: "zotflow-note-title" },
            { at: 0, kind: "separator" },
        ]);
    });

    test("follows edits of the first line", () => {
        const state = stateOf("Title\nBody");
        const next = state.update({
            changes: { from: 5, insert: " longer" },
        }).state;
        expect(decorations(next)).toEqual([
            { at: 0, kind: "zotflow-note-title" },
            { at: 12, kind: "separator" },
        ]);
        const joined = next.update({ changes: { from: 12, to: 13 } }).state;
        expect(decorations(joined)).toEqual([
            { at: 0, kind: "zotflow-note-title" },
            { at: 16, kind: "separator" },
        ]);
    });

    test("not where live preview draws the line as a widget", () => {
        for (const line of [
            "| a | b |",
            "> [!note] x",
            "```js",
            "$$",
            "---",
            "<!-- c -->",
            "%% c %%",
        ]) {
            expect(showsTitle(line), line).toBe(false);
            expect(decorations(stateOf(`${line}\nBody`)), line).toEqual([]);
        }
        for (const line of [
            "# Title",
            "Plain title",
            "**Bold** title",
            "- item",
            "",
        ]) {
            expect(showsTitle(line), line).toBe(true);
        }
    });
});
