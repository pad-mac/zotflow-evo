/**
 * ZotFlow Evo: `ui/editor/evo-drop.ts` — what a comment or a highlight
 * dragged out of the reader becomes in a note.
 *
 * The text ends up in the user's note, so the cases pin the exact output:
 * the quotation marks, where the reference goes, what the colour tables do,
 * and which drops are left to the citation formats.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
    EVO_DROP_BLOCKS_MIME,
    composeDrop,
    handleBlockDrop,
    handleReaderDrop,
    plainCommentDrop,
    readerLink,
} from "ui/editor/evo-drop";

import { defaultListCallouts } from "utils/evo-list-callouts";

import type { Editor } from "obsidian";
import type { AnnotationJSON } from "types/zotero-reader";
import type { ZotFlowCitationPayload } from "ui/editor/citation-helper";

interface MockState {
    evoDropLinkTemplate: string;
    evoListCallouts: unknown;
    rendered: { libraryID: number; key: string; source: string; extra: Record<string, unknown> }[];
    renderRejects: boolean;
    notices: string[];
    errors: string[];
}

const state = vi.hoisted(() => ({
    evoDropLinkTemplate: "TEMPLATE",
    evoListCallouts: undefined,
    rendered: [],
    renderRejects: false,
    notices: [],
    errors: [],
})) as unknown as MockState;

vi.mock("services/services", () => ({
    services: {
        get settings() {
            return {
                evoDropLinkTemplate: state.evoDropLinkTemplate,
                evoListCallouts: state.evoListCallouts,
            };
        },
        logService: { error: (m: string) => state.errors.push(m) },
        notificationService: {
            notify: (_type: string, m: string) => state.notices.push(m),
        },
    },
}));

// The worker renders the reference; here it is "(ref p. <page>)".
vi.mock("bridge", () => ({
    workerBridge: {
        displayTitle: {
            renderTemplate: (
                libraryID: number,
                key: string,
                source: string,
                extra: Record<string, unknown>,
            ) => {
                state.rendered.push({ libraryID, key, source, extra });
                return state.renderRejects
                    ? Promise.reject(new Error("template blew up"))
                    : Promise.resolve(`  (ref p. ${String(extra.page)})\n`);
            },
        },
    },
}));

function annotation(patch: Partial<AnnotationJSON> = {}): AnnotationJSON {
    return {
        id: "ANNO0001",
        libraryID: 7,
        parentItem: "ATTACH01",
        type: "highlight",
        text: "the highlighted words",
        comment: "my comment",
        color: "#ffd400",
        pageLabel: "12",
        position: { pageIndex: 11, rects: [] },
        ...patch,
    } as AnnotationJSON;
}

/**
 * An editor over a plain string, enough for the position calls the module
 * makes. The cursor is kept as an offset; positions are lines and columns.
 */
function fakeEditor(initial = "", cursor = initial.length) {
    let doc = initial;
    let cur = cursor;
    const posToOffset = (pos: { line: number; ch: number }) =>
        doc.split("\n").slice(0, pos.line).reduce((n, l) => n + l.length + 1, 0) + pos.ch;
    const offsetToPos = (offset: number) => {
        const before = doc.slice(0, offset).split("\n");
        return { line: before.length - 1, ch: before[before.length - 1]!.length };
    };
    const editor = {
        getValue: () => doc,
        getLine: (line: number) => doc.split("\n")[line] ?? "",
        getCursor: () => offsetToPos(cur),
        posToOffset,
        offsetToPos,
        replaceRange: (
            text: string,
            pos: { line: number; ch: number },
            end?: { line: number; ch: number },
        ) => {
            const at = posToOffset(pos);
            const to = end ? posToOffset(end) : at;
            doc = doc.slice(0, at) + text + doc.slice(to);
        },
        setCursor: (pos: { line: number; ch: number }) => {
            cur = posToOffset(pos);
        },
    };
    return {
        editor: editor as unknown as Editor,
        get doc() {
            return doc;
        },
        get cursor() {
            return cur;
        },
        type(text: string) {
            doc += text;
            cur = doc.length;
        },
    };
}

const drop = (mods: Partial<Record<"shiftKey" | "ctrlKey" | "metaKey" | "altKey", boolean>> = {}) =>
    ({ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods }) as DragEvent;

const payload = (patch: Partial<ZotFlowCitationPayload> = {}): ZotFlowCitationPayload => ({
    type: "zotflow-citation",
    libraryID: 7,
    key: "PARENT01",
    annotations: [annotation()],
    evoSource: "comment",
    ...patch,
});

const ANNOTATION_LINK =
    "obsidian://zotflow?type=open-annotation&libraryID=7&key=ANNO0001";

beforeEach(() => {
    state.evoDropLinkTemplate = "TEMPLATE";
    state.evoListCallouts = defaultListCallouts();
    state.rendered = [];
    state.renderRejects = false;
    state.notices = [];
    state.errors = [];
});

describe("readerLink", () => {
    it("opens the annotation when there is one", () => {
        expect(readerLink(annotation())).toBe(ANNOTATION_LINK);
    });

    it("opens the attachment at the page for selected text, which has no annotation", () => {
        const link = readerLink(annotation({ id: undefined as unknown as string }));
        expect(link).toBe(
            "obsidian://zotflow?type=open-attachment&libraryID=7&key=ATTACH01&navigation=" +
                encodeURIComponent(JSON.stringify({ pageIndex: 11 })),
        );
    });

    it("opens a snapshot at the passage for selected text: its place is a selector, not a page", () => {
        const selector = {
            type: "CssSelector",
            value: "#p3",
            refinedBy: { type: "TextPositionSelector", start: 5, end: 30 },
        };
        const link = readerLink(
            annotation({
                id: undefined as unknown as string,
                position: selector as unknown as AnnotationJSON["position"],
            }),
        );
        expect(link).toBe(
            "obsidian://zotflow?type=open-attachment&libraryID=7&key=ATTACH01&navigation=" +
                encodeURIComponent(JSON.stringify({ position: selector })),
        );
    });
});

describe("composeDrop", () => {
    it("puts a highlight's text in quotation marks, the reference after it", () => {
        expect(composeDrop("highlight", annotation(), "(ref)")).toBe(
            "“the highlighted words” (ref)",
        );
    });

    it("drops a comment as it is, the reference after it", () => {
        expect(composeDrop("comment", annotation({ comment: "  spaced  " }), "(ref)")).toBe(
            "spaced (ref)",
        );
    });

    it("starts with the list callout's syntax, when there is one", () => {
        expect(composeDrop("highlight", annotation(), "(ref)", "#hl/yellow")).toBe(
            "#hl/yellow “the highlighted words” (ref)",
        );
        expect(composeDrop("comment", annotation(), "(ref)", "#cm/yellow")).toBe(
            "#cm/yellow my comment (ref)",
        );
        expect(composeDrop("comment", annotation({ comment: "" }), "", "#cm/yellow")).toBe("");
    });

    it("drops only the reference for a highlight without text (an image)", () => {
        expect(composeDrop("highlight", annotation({ text: "" }), "(ref)")).toBe("(ref)");
    });

    it("drops no stray space when there is no reference", () => {
        expect(composeDrop("highlight", annotation(), "")).toBe("“the highlighted words”");
    });
});

describe("plainCommentDrop", () => {
    it("joins the comments, skipping empty ones", () => {
        expect(
            plainCommentDrop([
                annotation({ comment: " one " }),
                annotation({ comment: "" }),
                annotation({ comment: "two" }),
            ]),
        ).toBe("one\ntwo");
    });
});

describe("handleReaderDrop", () => {
    it("leaves a drop that did not start in the reader alone", () => {
        const e = fakeEditor("x");
        expect(handleReaderDrop(drop(), e.editor, payload({ evoSource: undefined }))).toBe(false);
        expect(handleReaderDrop(drop(), e.editor, payload({ annotations: [] }))).toBe(false);
        expect(e.doc).toBe("x");
    });

    it("leaves a drop with a modifier key to the citation formats", () => {
        const e = fakeEditor();
        for (const mod of ["shiftKey", "ctrlKey", "metaKey", "altKey"] as const) {
            expect(handleReaderDrop(drop({ [mod]: true }), e.editor, payload())).toBe(false);
            expect(handleReaderDrop(drop({ [mod]: true }), e.editor, payload({ evoSource: "highlight" }))).toBe(false);
        }
    });

    it("dropped in a list item with text: a new item below it (beta.41), the cursor behind it", async () => {
        const e = fakeEditor("- ab", 3);
        expect(handleReaderDrop(drop(), e.editor, payload({ evoSource: "highlight" }))).toBe(true);
        await vi.waitFor(() => expect(e.doc).not.toBe("- ab"));
        const item = "- #hl/yellow “the highlighted words” (ref p. 12)";
        expect(e.doc).toBe(`- ab\n${item}`);
        expect(e.cursor).toBe(e.doc.length);
    });

    it("into an empty task, after its checkbox", async () => {
        const e = fakeEditor("- [ ] ", 0);
        handleReaderDrop(drop(), e.editor, payload({ evoSource: "highlight" }));
        await vi.waitFor(() => expect(e.doc).not.toBe("- [ ] "));
        expect(e.doc).toBe("- [ ] #hl/yellow “the highlighted words” (ref p. 12)");
    });

    it("inside a paragraph: a list item on a line of its own below it, the line not split (beta.41)", async () => {
        const e = fakeEditor("ab", 1);
        handleReaderDrop(drop(), e.editor, payload({ evoSource: "highlight" }));
        await vi.waitFor(() => expect(e.doc).not.toBe("ab"));
        const item = "- #hl/yellow “the highlighted words” (ref p. 12)";
        expect(e.doc).toBe(`ab\n${item}`);
        expect(e.cursor).toBe(`ab\n${item}`.length);
    });

    it("writes no syntax for a colour whose syntax is empty", async () => {
        const callouts = defaultListCallouts();
        callouts.highlight.ffd400!.syntax = "";
        state.evoListCallouts = callouts;
        const e = fakeEditor("");
        handleReaderDrop(drop(), e.editor, payload({ evoSource: "highlight" }));
        await vi.waitFor(() => expect(e.doc).not.toBe(""));
        expect(e.doc).toBe("- “the highlighted words” (ref p. 12)");
    });

    it("renders the reference with the item's key and the annotation's values", async () => {
        const e = fakeEditor("");
        handleReaderDrop(drop(), e.editor, payload({ evoSource: "highlight" }));
        await vi.waitFor(() => expect(state.rendered).toHaveLength(1));
        const call = state.rendered[0]!;
        expect([call.libraryID, call.key, call.source]).toEqual([7, "PARENT01", "TEMPLATE"]);
        expect(call.extra).toMatchObject({
            text: "the highlighted words",
            comment: "my comment",
            page: "12",
            link: ANNOTATION_LINK,
            color: "#ffd400",
        });
    });

    it("gives the template no page for an annotation without one (a snapshot), so it can leave it out", async () => {
        const e = fakeEditor("");
        handleReaderDrop(
            drop(),
            e.editor,
            payload({ evoSource: "highlight", annotations: [annotation({ pageLabel: "" })] }),
        );
        await vi.waitFor(() => expect(state.rendered).toHaveLength(1));
        const extra = state.rendered[0]!.extra;
        expect("page" in extra).toBe(true);
        expect(extra.page).toBeUndefined();
    });

    it("drops comments one per line, each with its own reference and its colour's syntax; empty ones are skipped", async () => {
        const e = fakeEditor("");
        handleReaderDrop(
            drop(),
            e.editor,
            payload({
                annotations: [
                    annotation(),
                    annotation({ id: "ANNO0002", color: "#ff6666", comment: "second", pageLabel: "3" }),
                    annotation({ id: "ANNO0003", comment: "  " }),
                ],
            }),
        );
        await vi.waitFor(() => expect(e.doc).not.toBe(""));
        expect(e.doc).toBe("- #cm/yellow my comment (ref p. 12)\n- #cm/red second (ref p. 3)");
        expect(state.rendered).toHaveLength(2);
    });

    it("drops without a reference, and without asking the worker, when the template is empty", async () => {
        state.evoDropLinkTemplate = "   ";
        const e = fakeEditor("");
        handleReaderDrop(drop(), e.editor, payload({ evoSource: "highlight" }));
        await vi.waitFor(() => expect(e.doc).toBe("- #hl/yellow “the highlighted words”"));
        expect(state.rendered).toHaveLength(0);
    });

    it("inserts at the cursor's new place if the note changed while the reference rendered", async () => {
        const e = fakeEditor("start");
        handleReaderDrop(drop(), e.editor, payload());
        e.type(" more ");
        await vi.waitFor(() => expect(e.doc).toContain("(ref"));
        expect(e.doc).toBe("start more \n- #cm/yellow my comment (ref p. 12)");
    });

    it("says so and inserts nothing when the template fails", async () => {
        state.renderRejects = true;
        const e = fakeEditor("keep");
        expect(handleReaderDrop(drop(), e.editor, payload({ evoSource: "highlight" }))).toBe(true);
        await vi.waitFor(() => expect(state.notices).toHaveLength(1));
        expect(e.doc).toBe("keep");
        expect(state.errors).toHaveLength(1);
    });
});

describe("handleBlockDrop (the local reader, beta.41)", () => {
    const blockDrop = (
        data: Record<string, string>,
        mods: Partial<Record<"shiftKey" | "ctrlKey" | "metaKey" | "altKey", boolean>> = {},
    ) => {
        const evt = {
            ...drop(mods),
            prevented: false,
            dataTransfer: { getData: (type: string) => data[type] ?? "" },
            preventDefault() {
                this.prevented = true;
            },
        };
        return evt as unknown as DragEvent & { prevented: boolean };
    };

    it("drops embeds as paragraphs of their own below the paragraph", () => {
        const e = fakeEditor("some text\nmore", 4);
        const evt = blockDrop({
            [EVO_DROP_BLOCKS_MIME]: JSON.stringify(["![[n#^a]]", "![[n#^b]]"]),
        });
        expect(handleBlockDrop(evt, e.editor)).toBe(true);
        expect(evt.prevented).toBe(true);
        expect(e.doc).toBe("some text\nmore\n\n![[n#^a]]\n\n![[n#^b]]");
        expect(e.cursor).toBe(e.doc.length);
    });

    it("leaves other drops, a modifier key and broken data to Obsidian", () => {
        const e = fakeEditor("x", 1);
        const blocks = { [EVO_DROP_BLOCKS_MIME]: JSON.stringify(["c"]) };
        expect(handleBlockDrop(blockDrop({ "text/plain": "c" }), e.editor)).toBe(false);
        expect(handleBlockDrop(blockDrop(blocks, { shiftKey: true }), e.editor)).toBe(false);
        expect(handleBlockDrop(blockDrop({ [EVO_DROP_BLOCKS_MIME]: "{" }), e.editor)).toBe(false);
        expect(handleBlockDrop(blockDrop({ [EVO_DROP_BLOCKS_MIME]: "\"c\"" }), e.editor)).toBe(false);
        expect(handleBlockDrop(blockDrop({ [EVO_DROP_BLOCKS_MIME]: "[\" \", 3]" }), e.editor)).toBe(false);
        expect(e.doc).toBe("x");
    });
});
