/**
 * YAML frontmatter — `---\nkey: v\n---` at the very start of a note.
 *
 * Zotero's note schema has nowhere to keep it. Strategy: **preserve** as
 * syntax. The frontmatter goes to Zotero as the note's first code block,
 * holding the lines as typed, and comes back from there:
 *
 * ```
 * ---                  <pre>---
 * tags: [a, b]   ⇄     tags: [a, b]
 * ---                  ---</pre>
 * ```
 *
 * Only where the markdown is a whole note as Obsidian shows it — the note
 * editor (`FeatureContext.frontmatter`). In a source note the note is a
 * region in the middle of a file, where Obsidian reads `---` as a rule, not
 * as frontmatter; there the carrier stays a code block both ways, so it is
 * never mistaken for one.
 *
 * Lifted before parsing, like `ZF_NOTE_META`: frontmatter exists only at
 * offset 0, so this anchored match cannot collide with document content —
 * the reason the pipeline otherwise never touches the raw string (README §2).
 * `remark-frontmatter` is not composed in: a dependency for one anchored
 * block, and its syntax would be live wherever the parser runs.
 */

import { stringifyAs } from "./types";

import type { Code, Literal, Root as MRoot } from "mdast";
import type { FeatureContext, SyntaxFeature } from "./types";

/** Frontmatter read back from Zotero, written as it was typed. */
export interface ZoteroFrontmatter extends Literal {
    type: "zoteroFrontmatter";
    /** The lines between the two `---`. */
    value: string;
}

declare module "mdast" {
    interface RootContentMap {
        zoteroFrontmatter: ZoteroFrontmatter;
    }
}

/** At offset 0: `---`, the lines, `---` (Obsidian's rule). */
const LEADING_RE = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/;

/** The carrier as a code block's text. */
const CARRIER_RE = /^---\n(?:([\s\S]*?)\n)?---$/;

/** Splits leading frontmatter off a note's markdown (`yaml` null when there is none). */
export function liftFrontmatter(md: string): {
    yaml: string | null;
    rest: string;
} {
    const m = LEADING_RE.exec(md);
    if (!m) return { yaml: null, rest: md };
    return { yaml: m[1] ?? "", rest: md.slice(m[0].length) };
}

function written(yaml: string): string {
    return yaml ? `---\n${yaml}\n---` : "---\n---";
}

/** The code block frontmatter is stored in Zotero as. */
export function frontmatterBlock(yaml: string): Code {
    return { type: "code", lang: null, meta: null, value: written(yaml) };
}

export const frontmatterFeature: SyntaxFeature = {
    name: "frontmatter",

    /** The note's first block, when it is the carrier, is the frontmatter. */
    transformMdastIn(tree: MRoot, ctx: FeatureContext) {
        if (!ctx.frontmatter) return;
        const first = tree.children[0];
        if (first?.type !== "code" || first.lang) return;
        const m = CARRIER_RE.exec(first.value);
        if (!m) return;
        tree.children[0] = { type: "zoteroFrontmatter", value: m[1] ?? "" };
    },

    stringifyHandlers: () => ({
        zoteroFrontmatter: stringifyAs<ZoteroFrontmatter>((node) =>
            written(node.value),
        ),
    }),
};
