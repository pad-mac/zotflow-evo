/**
 * ZotFlow Evo (beta.40): the name shown after an annotation in the library's
 * item pane, the annotation strip tab and the annotation browser — in a
 * group library only. It is the name Zotero's reader shows
 * (`Zotero.Annotations.toJSONSync`, ported in db/annotation.ts): the name
 * stored with the annotation, else its creator's. The reader's note strip
 * follows the same rule (`strip-author.mjs` in the reader fork).
 */

import type { AnnotationJSON } from "types/zotero-reader";

export function shownAnnotationAuthor(
    annotation: Pick<AnnotationJSON, "authorName" | "isAuthorNameAuthoritative">,
    inGroup: boolean,
): string {
    if (!inGroup && !annotation.isAuthorNameAuthoritative) return "";
    return typeof annotation.authorName === "string"
        ? annotation.authorName.trim()
        : "";
}

/** `text` as a CSS string, for `content:` (the name after a comment):
 *  quotes and backslashes escaped, a run of control characters (a line
 *  break, a tab) one space. */
export function cssString(text: string): string {
    let out = "";
    let gap = false;
    for (const ch of text) {
        const code = ch.charCodeAt(0);
        if (code < 0x20 || code === 0x7f) {
            if (!gap) out += " ";
            gap = true;
            continue;
        }
        gap = false;
        out += ch === "\\" || ch === '"' ? "\\" + ch : ch;
    }
    return `"${out}"`;
}
