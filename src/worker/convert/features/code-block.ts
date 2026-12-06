/**
 * Code blocks and inline code.
 *
 * Zotero's `codeBlock` schema carries no language attribute — `toDOM` emits a
 * bare `<pre>` — so a fence info string (```` ```python ````, ```` ```mermaid ````)
 * has no attribute to live in. It is **preserved** as syntax instead: a fence
 * with an info string goes to Zotero with its fence lines inside the code
 * block, and comes back as that fence.
 *
 * ```
 * ```mermaid            <pre>```mermaid
 * graph TD      ⇄       graph TD
 * ```                   ```</pre>
 * ```
 *
 * In Zotero the block shows the fence it came from; in Obsidian it is the
 * fence again, so a diagram renders as one. A fence without an info string
 * needs nothing carried and stays a bare `<pre>`.
 *
 * The carrier is read back only in the exact form it is written in (the same
 * fence on both ends, as long as that content needs — see `fenceFor`), so a
 * round trip is a fixed point. A Zotero code block that merely contains a
 * different fence stays content.
 *
 * Everything inside the fence is preserved exactly, which is the part that
 * matters: all the syntax handling in this pipeline runs on the AST, where a
 * fence is a single opaque `code` node.
 */

import { toText } from "hast-util-to-text";
import { visit } from "unist-util-visit";

import { stringifyAs } from "./types";

import type { Root as HRoot } from "hast";
import type { Code, Root as MRoot } from "mdast";
import type { SyntaxFeature } from "./types";

/**
 * The fence that encloses `value`: backticks, one more than its longest
 * backtick run and at least three — otherwise an inner ``` would close the
 * outer fence, which happens whenever a note documents fenced code.
 */
export function fenceFor(value: string): string {
    let longestRun = 0;
    for (const run of value.match(/`+/g) ?? []) {
        if (run.length > longestRun) longestRun = run.length;
    }
    return "`".repeat(Math.max(3, longestRun + 1));
}

/** The info string of a fence: its language, then the rest of the line. */
function infoOf(node: Code): string {
    return [node.lang, node.meta].filter(Boolean).join(" ").trim();
}

/** The carrier a fence with an info string is stored in Zotero as. */
export function carryFence(info: string, value: string): string {
    const fence = fenceFor(value);
    return `${fence}${info}\n${value}\n${fence}`;
}

/** Opening fence line, body, the same fence closing. */
const CARRIER_RE = /^(`{3,})([^`\n]*\S[^`\n]*)\n(?:([\s\S]*)\n)?\1$/;

/**
 * The fence a code block's text carries, when it is exactly the carrier
 * `carryFence` writes: `null` for anything else.
 */
export function readCarriedFence(
    text: string,
): { lang: string; meta: string | null; value: string } | null {
    const m = CARRIER_RE.exec(text);
    if (!m) return null;
    const fence = m[1]!;
    const value = m[3] ?? "";
    // Written by another hand (a longer or shorter fence than this content
    // needs): reading it would change the stored text on the way back.
    if (fence !== fenceFor(value)) return null;
    const info = m[2]!.trim();
    const space = info.search(/\s/);
    return space < 0
        ? { lang: info, meta: null, value }
        : {
              lang: info.slice(0, space),
              meta: info.slice(space).trim() || null,
              value,
          };
}

export const codeBlockFeature: SyntaxFeature = {
    name: "code-block",

    /** A Zotero code block holding a carried fence becomes that fence. */
    transformMdastIn(tree: MRoot) {
        visit(tree, "code", (node) => {
            if (node.lang) return;
            const carried = readCarriedFence(node.value);
            if (!carried) return;
            node.lang = carried.lang;
            node.meta = carried.meta;
            node.value = carried.value;
        });
    },

    stringifyHandlers: () => ({
        code: stringifyAs<Code>((node) => {
            const fence = fenceFor(node.value);
            return `${fence}${infoOf(node)}\n${node.value}\n${fence}`;
        }),
    }),

    /**
     * A fence with an info string: the fence lines go into the block, the
     * one place Zotero keeps them. An info string holding a backtick (only
     * possible after a `~~~` fence) cannot follow a backtick fence and is
     * left out, as before.
     */
    transformMdastOut(tree: MRoot) {
        visit(tree, "code", (node) => {
            const info = infoOf(node);
            node.lang = null;
            node.meta = null;
            if (!info || info.includes("`")) return;
            node.value = carryFence(info, node.value);
        });
    },

    /**
     * Replace `<code>` inside `<pre>` with its text — Zotero's `codeBlock`
     * takes `text*` content directly, with no inner `<code>` element.
     *
     * Registered after the math feature, which needs its
     * `<code class="… math-display">` rewritten before this pass would erase
     * it.
     */
    transformHast(tree: HRoot) {
        visit(tree, "element", (node) => {
            if (node.tagName !== "pre") return;
            node.children = node.children.map((child) => {
                if (child.type !== "element" || child.tagName !== "code") {
                    return child;
                }
                const value = toText(child, { whitespace: "pre-wrap" });
                return {
                    type: "text" as const,
                    value: value.endsWith("\n") ? value.slice(0, -1) : value,
                };
            });
        });
    },
};
