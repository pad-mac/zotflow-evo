/**
 * ZotFlow Evo (fork): the list callouts of annotations, one per kind
 * (highlight, comment) and Zotero colour, each with the syntax that starts
 * it (a tag, `#hl/red`), an icon and a colour. Source notes and annotations
 * dropped into notes write the syntax; the list callouts built into the
 * plugin (`ui/editor/list-callouts`) draw it. Pure. See FORK.md.
 */
import { DEFAULT_TAG_NAMES } from "utils/evo-annotation-colors";

import type { Callout } from "ui/editor/list-callouts/model";

export type CalloutKind = "highlight" | "comment";

export interface EvoCalloutEntry {
    /** What starts the callout: a tag such as `#hl/yellow` (empty: none written). */
    syntax: string;
    /** An Obsidian icon id (empty: the syntax itself is shown). */
    icon: string;
    /** `r, g, b`. */
    color: string;
}

export interface EvoListCallouts {
    /** Draw the callouts (in the editor and in reading view). */
    enabled: boolean;
    /** The callout's icon stands in for the list's bullet. */
    hideBullets: boolean;
    /** Items nested under a callout take its colour. */
    colorNestedItems: boolean;
    /** By colour (`ffd400`, …). */
    highlight: Record<string, EvoCalloutEntry>;
    comment: Record<string, EvoCalloutEntry>;
}

/** Zotero's eight colours, in the reader's order. */
export const CALLOUT_COLORS = [
    "ffd400",
    "ff6666",
    "5fb236",
    "2ea8e5",
    "a28ae5",
    "e56eee",
    "f19837",
    "aaaaaa",
] as const;

export const HIGHLIGHT_ICON = "lucide-file-input";
export const COMMENT_ICON = "lucide-square-dashed";

/** The tag's first part for each kind. */
const KIND_TAG: Record<CalloutKind, string> = { highlight: "hl", comment: "cm" };

/** `ff6666` → `255, 102, 102`. */
export function hexToRgb(hex: string): string {
    const h = hex.replace(/^#/, "");
    const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
    if (!Number.isFinite(n)) return "158, 158, 158";
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

/** `255, 102, 102` → `#ff6666`. */
export function rgbToHex(rgb: string): string {
    const parts = rgb.split(",").map((v) => Math.max(0, Math.min(255, parseInt(v.trim(), 10) || 0)));
    return "#" + parts.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
}

/**
 * The colour a callout of an annotation colour starts with: its own, but
 * yellow (the colour most highlights have) a grey, and grey a darker one.
 */
export function defaultCalloutColor(hex: string): string {
    const id = hex.replace(/^#/, "").toLowerCase();
    if (id === "ffd400") return "158, 158, 158";
    if (id === "aaaaaa") return "104, 104, 104";
    return hexToRgb(id);
}

/** The default entries, with the colour names the notes' tags use. */
export function defaultListCallouts(tagNames: Record<string, string> = {}): EvoListCallouts {
    const table = (kind: CalloutKind): Record<string, EvoCalloutEntry> => {
        const out: Record<string, EvoCalloutEntry> = {};
        for (const hex of CALLOUT_COLORS) {
            const name = tagNames[hex] || DEFAULT_TAG_NAMES[hex] || hex;
            out[hex] = {
                syntax: `#${KIND_TAG[kind]}/${name}`,
                icon: kind === "highlight" ? HIGHLIGHT_ICON : COMMENT_ICON,
                color: defaultCalloutColor(hex),
            };
        }
        return out;
    };
    return {
        enabled: true,
        hideBullets: false,
        colorNestedItems: false,
        highlight: table("highlight"),
        comment: table("comment"),
    };
}

/** The settings as stored, made whole (rows or fields missing from an older save take the defaults). */
export function normalizeListCallouts(
    stored: Partial<EvoListCallouts> | null | undefined,
    tagNames: Record<string, string> = {},
): EvoListCallouts {
    const base = defaultListCallouts(tagNames);
    if (!stored || typeof stored !== "object") return base;
    const merge = (kind: CalloutKind) => {
        const out: Record<string, EvoCalloutEntry> = {};
        for (const hex of CALLOUT_COLORS) {
            const s = stored[kind]?.[hex];
            const d = base[kind][hex]!;
            out[hex] = {
                syntax: typeof s?.syntax === "string" ? s.syntax.trim() : d.syntax,
                icon: typeof s?.icon === "string" ? s.icon : d.icon,
                color: typeof s?.color === "string" && /^\s*\d+\s*,\s*\d+\s*,\s*\d+\s*$/.test(s.color) ? s.color : d.color,
            };
        }
        return out;
    };
    return {
        enabled: stored.enabled ?? base.enabled,
        hideBullets: stored.hideBullets ?? base.hideBullets,
        colorNestedItems: stored.colorNestedItems ?? base.colorNestedItems,
        highlight: merge("highlight"),
        comment: merge("comment"),
    };
}

/** The syntax written for an annotation of this kind and colour ('' for none). */
export function calloutSyntax(
    settings: EvoListCallouts | null | undefined,
    kind: CalloutKind,
    color: string | undefined,
): string {
    const hex = (color ?? "").replace(/^#/, "").toLowerCase();
    return settings?.[kind]?.[hex]?.syntax?.trim() ?? "";
}

/** The callouts the renderers draw: every row with a syntax (a later row wins a repeated one). */
export function calloutsOf(settings: EvoListCallouts): Callout[] {
    const out = new Map<string, Callout>();
    for (const kind of ["highlight", "comment"] as const) {
        for (const hex of CALLOUT_COLORS) {
            const e = settings[kind][hex];
            if (!e?.syntax) continue;
            out.set(e.syntax.toLowerCase(), {
                char: e.syntax,
                color: e.color,
                ...(e.icon ? { icon: e.icon } : {}),
            });
        }
    }
    return [...out.values()];
}

/* ------------------------------------------------------------------ */
/*  Dropped annotations as list items                                 */
/* ------------------------------------------------------------------ */

/** A list item's marker and any task checkbox. */
const LIST_LINE = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/;
/** A list marker at the start of some text. */
const LEADING_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/;

/** Text without a list marker it starts with (the list item is made where it is dropped). */
export function withoutListMarker(text: string): string {
    return text.replace(LEADING_MARKER, "");
}

/**
 * Where and what to insert for dropped lines at `ch` of `line`. Inside a
 * list item (a task too) the first goes where it was dropped (after the
 * marker, if dropped on it) and the others become items below it; anywhere
 * else each becomes a list item of its own, on a line of its own. `end` is
 * where in `text` the last item ends (where the cursor goes).
 */
export function asListItems(
    line: string,
    ch: number,
    items: string[],
): { ch: number; text: string; end: number } {
    const list = items.filter(Boolean);
    if (!list.length) return { ch, text: "", end: 0 };
    const inList = LIST_LINE.exec(line);
    if (inList) {
        const indent = inList[1] ?? "";
        const text = list.join(`\n${indent}- `);
        return { ch: Math.max(ch, inList[0].length), text, end: text.length };
    }
    const before = line.slice(0, ch);
    const after = line.slice(ch);
    // A line of only indentation keeps it, for every item.
    const indent = /^\s*$/.test(before) ? before : "";
    const lead = before.trim() ? "\n" : "";
    const tail = after.trim() ? "\n" : "";
    const text = list
        .map((item, i) => `${i === 0 && !lead ? "" : indent}- ${item}`)
        .join("\n");
    return { ch, text: lead + text + tail, end: lead.length + text.length };
}
