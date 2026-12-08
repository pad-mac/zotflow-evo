/** ZotFlow Evo (beta.40): the name after an annotation in the library's panes. */
import { describe, expect, test } from "vitest";

import { cssString, shownAnnotationAuthor } from "utils/evo-annotation-author";

describe("shownAnnotationAuthor", () => {
    test("in a group: the creator's name, or one stored with the annotation", () => {
        expect(shownAnnotationAuthor({ authorName: "rschell", isAuthorNameAuthoritative: true }, true)).toBe("rschell");
        expect(shownAnnotationAuthor({ authorName: " m.weber " }, true)).toBe("m.weber");
    });

    test("elsewhere: none, not even a stored one", () => {
        expect(shownAnnotationAuthor({ authorName: "Acrobat User" }, false)).toBe("");
    });

    test("no name: none", () => {
        expect(shownAnnotationAuthor({}, true)).toBe("");
        expect(shownAnnotationAuthor({ authorName: "" }, true)).toBe("");
    });
});

describe("cssString", () => {
    test("quotes, backslashes and line breaks cannot end the string", () => {
        expect(cssString("Ann")).toBe('"Ann"');
        expect(cssString('A "B" C')).toBe('"A \\"B\\" C"');
        expect(cssString("a\\b")).toBe('"a\\\\b"');
        expect(cssString("a\nb\tc")).toBe('"a b c"');
        expect(cssString("a\r\n\u007fb")).toBe('"a b"');
    });
});
