/**
 * ZotFlow Evo (beta.41): where dropped highlights and comments go in a note.
 *
 * A drop is a block of its own and never splits a line:
 *
 * - on an empty line, or an empty list item, the first goes on that line;
 * - on a line with text, they go on new lines below the block the line
 *   belongs to (a paragraph, a list item with its sub-items, a heading),
 *   or above the line when dropped before its text at the start of a
 *   block;
 * - new lines keep the line's quote or callout prefix (`> `) and its
 *   indentation, so a drop into a callout stays in it and a drop into a
 *   list is an item at that level.
 *
 * "list": each dropped text is a list item (`- `), as the drop templates
 * write them. "plain": each is a paragraph of its own (the local reader's
 * embeds and comments), with blank lines around it.
 *
 * A blank line is added after the drop where the line below would
 * otherwise run on into its last item (Markdown's lazy continuation).
 */

export interface DropPlacement {
    from: { line: number; ch: number };
    to: { line: number; ch: number };
    text: string;
    /** Where in `text` the last dropped line ends (the cursor goes there). */
    end: number;
}

export type DropMode = "list" | "plain";

interface Shape {
    /** Blockquote / callout prefix (`> `, `> > `), as written. */
    quote: string;
    depth: number;
    /** Indentation after the quote prefix. */
    indent: string;
    /** List marker with its space and any task box (`- `, `1. `, `- [ ] `). */
    mark: string;
    /** Everything up to the text. */
    head: string;
    /** The text. */
    content: string;
}

const QUOTE = /^(?:[ \t]*>[ \t]?)+/;
const LIST =
    /^([ \t]*)((?:[-*+]|\d{1,9}[.)])(?:[ \t]+(?:\[.\](?:[ \t]+|$))?|$))/;
/** Lines that start a block of their own (they do not continue a paragraph). */
const BLOCK =
    /^(?:#{1,6}(?:[ \t]|$)|```|~~~|\[!|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$|<)/;
/** One-line blocks: a heading, a callout's title line. */
const SINGLE = /^(?:#{1,6}(?:[ \t]|$)|\[!)/;
/** A thematic break (also the line that ends a note's properties). */
const RULE = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;

function shape(line: string): Shape {
    const quote = QUOTE.exec(line)?.[0] ?? "";
    const depth = (quote.match(/>/g) ?? []).length;
    const rest = line.slice(quote.length);
    const m = LIST.exec(rest);
    const indent = m ? (m[1] ?? "") : (/^[ \t]*/.exec(rest)?.[0] ?? "");
    const mark = m ? (m[2] ?? "") : "";
    const head = quote + indent + mark;
    return {
        quote,
        depth,
        indent,
        mark,
        head,
        content: line.slice(head.length),
    };
}

/** Indentation width, a tab as four columns. */
function width(indent: string): number {
    let w = 0;
    for (const c of indent) w = c === "\t" ? w + 4 - (w % 4) : w + 1;
    return w;
}

function isBlank(s: Shape): boolean {
    return !s.mark && !s.content.trim();
}

/** Whether `s` starts a block, at quote depth `depth` (else it would run on). */
function startsBlock(s: Shape, depth: number): boolean {
    if (s.depth > depth) return true;
    if (s.depth < depth) return false;
    return !!s.mark || BLOCK.test(s.content);
}

/** The last line of the block that line `n` belongs to (from `n` on). */
function blockEnd(lines: readonly string[], n: number): number {
    const at = shape(lines[n] ?? "");
    if (!at.mark && SINGLE.test(at.content)) return n;
    const level = width(at.indent);
    let end = n;
    for (let i = n + 1; i < lines.length; i++) {
        const s = shape(lines[i] ?? "");
        if (s.depth !== at.depth || isBlank(s)) break;
        if (at.mark) {
            // A list item: its sub-items and indented lines, and text that
            // runs on into it.
            if (
                s.mark
                    ? width(s.indent) <= level
                    : startsBlock(s, at.depth) && width(s.indent) <= level
            ) {
                break;
            }
        } else if (startsBlock(s, at.depth)) {
            break;
        }
        end = i;
    }
    return end;
}

/** The line that ends the note's properties (frontmatter), or -1. */
function propertiesEnd(lines: readonly string[]): number {
    if ((lines[0] ?? "").trimEnd() !== "---") return -1;
    for (let i = 1; i < lines.length; i++) {
        if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[i] ?? "")) return i;
    }
    return -1;
}

/** Whether `next` (the line after the drop) would run on into its last line. */
function runsOn(
    next: string | undefined,
    depth: number,
    mode: DropMode,
): boolean {
    if (next === undefined) return false;
    const s = shape(next);
    if (isBlank(s)) return false;
    if (mode === "plain") return true;
    return !startsBlock(s, depth);
}

/**
 * Where `items` dropped at `ch` of line `line` of `lines` go, as one
 * replacement; null when there is nothing to drop.
 */
export function placeDrop(
    lines: readonly string[],
    line: number,
    ch: number,
    items: readonly string[],
    mode: DropMode = "list",
): DropPlacement | null {
    const list = items.map((item) => item.trim()).filter(Boolean);
    if (!list.length) return null;
    // Never into the note's properties: after them.
    const props = propertiesEnd(lines);
    if (props >= 0 && line <= props) {
        if (props + 1 < lines.length) {
            return placeDrop(lines, props + 1, 0, list, mode);
        }
        const after = placeDrop([...lines, ""], props + 1, 0, list, mode);
        if (!after) return null;
        const end = (lines[props] ?? "").length;
        return {
            from: { line: props, ch: end },
            to: { line: props, ch: end },
            text: "\n" + after.text,
            end: after.end + 1,
        };
    }
    const text = lines[line] ?? "";
    const at = shape(text);
    const gap = at.quote.trimEnd();
    // New lines: at the line's level (in a list, the level of its item);
    // a bare `>` gets its space.
    const quote =
        at.quote && !/[ \t]$/.test(at.quote) ? at.quote + " " : at.quote;
    const base = quote + at.indent;
    const marker = mode === "list" ? "- " : "";
    const write = (item: string, first: string) => {
        const [head = "", ...more] = item.split("\n");
        const cont = base + " ".repeat(marker.length);
        return [
            first + head,
            ...more.map((l) => (l.trim() ? cont + l : gap)),
        ].join("\n");
    };
    const block = (firstLead: string) =>
        list
            .map((item, i) => write(item, i === 0 ? firstLead : base + marker))
            .join(mode === "plain" ? `\n${gap}\n` : "\n");

    // An empty line, or an empty list item: the drop starts on it.
    const empty = !at.content.trim();
    if (empty && (mode === "list" || !at.mark)) {
        const lead = at.mark
            ? at.head + (/[ \t]$/.test(at.head) ? "" : " ")
            : base + marker;
        let out = block(lead);
        const end = out.length;
        const prev = lines[line - 1];
        if (mode === "plain" && prev !== undefined && !isBlank(shape(prev))) {
            out = gap + "\n" + out;
        }
        const shift = out.length - end;
        if (runsOn(lines[line + 1], at.depth, mode)) out += "\n" + gap;
        return {
            from: { line, ch: 0 },
            to: { line, ch: text.length },
            text: out,
            end: end + shift,
        };
    }

    // Dropped before the text of a line that starts a block: above it.
    const prevLine = lines[line - 1];
    const prev = prevLine === undefined ? null : shape(prevLine);
    const startsHere =
        !prev ||
        isBlank(prev) ||
        prev.depth !== at.depth ||
        (!prev.mark &&
            (SINGLE.test(prev.content) || RULE.test(prev.content))) ||
        !!at.mark ||
        SINGLE.test(at.content);
    if (!empty && ch <= at.head.length && startsHere) {
        let out = block(base + marker);
        let end = out.length;
        if (mode === "plain" && prev && !isBlank(prev)) {
            out = gap + "\n" + out;
            end += gap.length + 1;
        }
        // The line below is the one dropped on: it must not run on.
        out += runsOn(text, at.depth, mode) ? `\n${gap}\n` : "\n";
        return { from: { line, ch: 0 }, to: { line, ch: 0 }, text: out, end };
    }

    // Else below the block the line belongs to.
    const last = blockEnd(lines, line);
    const lastText = lines[last] ?? "";
    let out =
        "\n" + (mode === "plain" ? gap + "\n" : "") + block(base + marker);
    const end = out.length;
    if (runsOn(lines[last + 1], at.depth, mode)) out += "\n" + gap;
    return {
        from: { line: last, ch: lastText.length },
        to: { line: last, ch: lastText.length },
        text: out,
        end,
    };
}
