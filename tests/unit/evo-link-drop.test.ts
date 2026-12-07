/**
 * ZotFlow Evo: `ui/editor/evo-link-drop.ts` — items dragged out of the
 * library browser, dropped into a note as links to their source notes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";

import {
    handleSourceLinkDrop,
    parseSourceLinksPayload,
    planLinkDrop,
    sourceLinkDropKind,
    ZOTFLOW_SOURCE_LINKS_MIME,
} from "ui/editor/evo-link-drop";
import { readableLinkLabel, shortTitleOf } from "utils/evo-library-model";

import type { Editor, MarkdownView } from "obsidian";

interface MockState {
    /** Source notes the index knows, by item key. */
    indexed: Record<string, string>;
    /** Paths the vault holds as files. */
    inVault: Set<string>;
    ensured: string[];
    ensureFails: Set<string>;
    notices: string[];
    /** ZotFlow Evo: numbered footnotes on; the citations resolved for them. */
    evoFootnotes: boolean;
    resolved: { item: unknown; format: string }[];
    /** ZotFlow Evo: the items a bibliography was asked for. */
    bibliography: unknown[];
}

const state = vi.hoisted(() => ({
    indexed: {},
    inVault: new Set<string>(),
    ensured: [],
    ensureFails: new Set<string>(),
    notices: [],
    evoFootnotes: false,
    resolved: [],
    bibliography: [],
})) as unknown as MockState;

vi.mock("services/services", () => ({
    services: {
        indexService: {
            getFileByKey: (key: string) =>
                state.indexed[key] ? { path: state.indexed[key] } : undefined,
        },
        app: {
            vault: {
                getAbstractFileByPath: (path: string) => {
                    if (!state.inVault.has(path)) return null;
                    const file = new TFile();
                    file.path = path;
                    return file;
                },
            },
            fileManager: {
                generateMarkdownLink: (file: TFile, sourcePath: string, _sub?: string, alias?: string) =>
                    `[[${file.path.replace(/\.md$/, "")}|${alias ?? `from ${sourcePath}`}]]`,
            },
        },
        get settings() {
            return { evoFootnotes: state.evoFootnotes };
        },
        citationService: {
            resolve: (item: { key: string }, format: string) => {
                state.resolved.push({ item, format });
                const citekey = item.key.toLowerCase();
                const label = `zfc${item.key}`;
                const evoCite = { citekey, locator: "", label: "page", prefix: "", suffix: "" };
                return Promise.resolve({
                    citation: `[^${label}]`,
                    citekey,
                    footnoteDef: `[^${label}]: [@${citekey}]`,
                    evoCite,
                });
            },
        },
        logService: { error: () => undefined },
        notificationService: {
            notify: (_type: string, m: string) => state.notices.push(m),
        },
    },
}));

vi.mock("bridge", () => ({
    workerBridge: {
        libraryTemplate: {
            renderBibliographyText: (items: { key: string }[]) => {
                state.bibliography.push(...items);
                return Promise.resolve(items.map((i) => `Entry ${i.key}.\n`));
            },
        },
        libraryNote: {
            ensureNotePath: (_libraryID: number, key: string) => {
                state.ensured.push(key);
                return state.ensureFails.has(key)
                    ? Promise.reject(new Error("no source note for this item"))
                    : Promise.resolve(`Source/@${key}.md`);
            },
        },
    },
}));

/** A multi-line editor over an array of lines. */
function fakeEditor(text: string, cursor: { line: number; ch: number }) {
    let lines = text.split("\n");
    let cur = { ...cursor };
    const offsetOf = (pos: { line: number; ch: number }) =>
        lines.slice(0, pos.line).reduce((n, l) => n + l.length + 1, 0) + pos.ch;
    const posOf = (offset: number) => {
        let line = 0;
        while (line < lines.length - 1 && offset > lines[line]!.length) {
            offset -= lines[line]!.length + 1;
            line += 1;
        }
        return { line, ch: offset };
    };
    const editor = {
        getValue: () => lines.join("\n"),
        getCursor: () => ({ ...cur }),
        getLine: (n: number) => lines[n] ?? "",
        posToOffset: offsetOf,
        offsetToPos: posOf,
        replaceRange: (insert: string, pos: { line: number; ch: number }) => {
            const doc = lines.join("\n");
            const at = offsetOf(pos);
            lines = (doc.slice(0, at) + insert + doc.slice(at)).split("\n");
        },
        setCursor: (pos: { line: number; ch: number }) => {
            cur = { ...pos };
        },
        /** One transaction: every change against the document as it was. */
        transaction: ({ changes }: { changes: { from: { line: number; ch: number }; to?: { line: number; ch: number }; text: string }[] }) => {
            let doc = lines.join("\n");
            const offs = changes
                .map((c) => ({ from: offsetOf(c.from), to: c.to ? offsetOf(c.to) : offsetOf(c.from), text: c.text }))
                .sort((a, b) => b.from - a.from);
            for (const c of offs) doc = doc.slice(0, c.from) + c.text + doc.slice(c.to);
            lines = doc.split("\n");
        },
    };
    return {
        editor: editor as unknown as Editor,
        get doc() {
            return lines.join("\n");
        },
        get cursor() {
            return cur;
        },
    };
}

const dropOf = (items: unknown, mods: Record<string, boolean | number> = {}, citation = "") => {
    let prevented = false;
    return {
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        ...mods,
        get defaultPrevented() {
            return prevented;
        },
        preventDefault: () => {
            prevented = true;
        },
        dataTransfer: {
            getData: (type: string) =>
                type === ZOTFLOW_SOURCE_LINKS_MIME && items !== undefined
                    ? JSON.stringify({ type: "zotflow-source-links", items })
                    : type === "application/zotflow-citation"
                      ? citation
                      : "",
        },
    } as unknown as DragEvent;
};

const info = { file: { path: "Notes/Reading.md" } } as unknown as MarkdownView;
const item = (key: string) => ({ libraryID: 1, key });

beforeEach(() => {
    state.indexed = { AAAA: "Source/@doe2024.md", BBBB: "Source/@roe2021.md", CCCC: "Source/@poe1845.md" };
    state.inVault = new Set(Object.values(state.indexed));
    state.ensured = [];
    state.ensureFails = new Set();
    state.notices = [];
    state.evoFootnotes = false;
    state.resolved = [];
    state.bibliography = [];
});

describe("planLinkDrop", () => {
    it("one link goes where the drop is and nowhere else", () => {
        expect(planLinkDrop("- item", ["[[a]]"])).toEqual({ atCursor: "[[a]]", afterLine: "" });
    });

    it("in plain text the further links each get a line", () => {
        expect(planLinkDrop("some text", ["[[a]]", "[[b]]", "[[c]]"])).toEqual({
            atCursor: "[[a]]",
            afterLine: "\n[[b]]\n[[c]]",
        });
    });

    it("in a list they each get a list line, with the same marker and indent", () => {
        expect(planLinkDrop("  * first", ["[[a]]", "[[b]]"]).afterLine).toBe("\n  * [[b]]");
        expect(planLinkDrop("- ", ["[[a]]", "[[b]]", "[[c]]"]).afterLine).toBe("\n- [[b]]\n- [[c]]");
        expect(planLinkDrop("\t+ x", ["[[a]]", "[[b]]"]).afterLine).toBe("\n\t+ [[b]]");
    });

    it("a numbered list counts on", () => {
        expect(planLinkDrop("3. third", ["[[a]]", "[[b]]", "[[c]]"]).afterLine).toBe("\n4. [[b]]\n5. [[c]]");
        expect(planLinkDrop("  9) x", ["[[a]]", "[[b]]"]).afterLine).toBe("\n  10) [[b]]");
    });

    it("a task list gets open tasks", () => {
        expect(planLinkDrop("- [x] done", ["[[a]]", "[[b]]"]).afterLine).toBe("\n- [ ] [[b]]");
    });

    it("quote markers carry over, with or without a list in them", () => {
        expect(planLinkDrop("> quoted", ["[[a]]", "[[b]]"]).afterLine).toBe("\n> [[b]]");
        expect(planLinkDrop("> - quoted item", ["[[a]]", "[[b]]"]).afterLine).toBe("\n> - [[b]]");
    });

    it("only real list markers start a list (a number with a full stop is one)", () => {
        expect(planLinkDrop("-not a list", ["[[a]]", "[[b]]"]).afterLine).toBe("\n[[b]]");
        expect(planLinkDrop("2024. A year", ["[[a]]", "[[b]]"]).afterLine).toBe("\n2025. [[b]]");
    });
});

describe("sourceLinkDropKind", () => {
    const k = (m: Partial<Record<"shiftKey" | "ctrlKey" | "metaKey" | "altKey", boolean>>) =>
        sourceLinkDropKind({ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...m });
    it("one kind per key alone, none for two", () => {
        expect(k({})).toBe("link");
        expect(k({ shiftKey: true })).toBe("footnote");
        expect(k({ ctrlKey: true })).toBe("readable");
        expect(k({ metaKey: true })).toBe("readable");
        expect(k({ altKey: true })).toBe("bibliography");
        expect(k({ ctrlKey: true, shiftKey: true })).toBeNull();
        expect(k({ altKey: true, metaKey: true })).toBeNull();
    });
});

describe("readableLinkLabel", () => {
    it("author - year - short title, leaving out what is missing", () => {
        expect(readableLinkLabel({ creator: "Kittler", year: "1980", title: "Autorschaft und Liebe" })).toBe(
            "Kittler - 1980 - Autorschaft und Liebe",
        );
        expect(readableLinkLabel({ creator: "", year: "", title: "Untitled" })).toBe("Untitled");
        expect(readableLinkLabel({ creator: "Kittler and Potrpa", year: "2013", title: "A [b] | c" })).toBe(
            "Kittler and Potrpa - 2013 - A b c",
        );
    });
    it("the short title: Zotero's own, else the title before its subtitle", () => {
        expect(shortTitleOf("Wie man abschafft, wovon man spricht: Der Gott der Philosophen", "")).toBe(
            "Wie man abschafft, wovon man spricht",
        );
        expect(shortTitleOf("Long Title: With Subtitle", "Long")).toBe("Long");
        expect(shortTitleOf("Was ist Aufklärung? Eine Antwort", undefined)).toBe("Was ist Aufklärung?");
        expect(shortTitleOf("Grammophon Film Typewriter", undefined)).toBe("Grammophon Film Typewriter");
        expect(shortTitleOf("<i>Discourse Networks</i> 1800/1900 — a reading", undefined)).toBe(
            "Discourse Networks 1800/1900",
        );
    });
});

describe("parseSourceLinksPayload", () => {
    it("accepts the browser's payload and drops malformed items", () => {
        expect(
            parseSourceLinksPayload(
                JSON.stringify({ type: "zotflow-source-links", items: [item("AAAA"), { key: 5 }, null] }),
            ),
        ).toEqual({ type: "zotflow-source-links", items: [item("AAAA")] });
    });

    it("rejects anything else", () => {
        expect(parseSourceLinksPayload("not json")).toBeNull();
        expect(parseSourceLinksPayload(JSON.stringify({ type: "zotflow-citation", items: [item("AAAA")] }))).toBeNull();
        expect(parseSourceLinksPayload(JSON.stringify({ type: "zotflow-source-links", items: [] }))).toBeNull();
        expect(parseSourceLinksPayload(JSON.stringify({ type: "zotflow-source-links" }))).toBeNull();
        expect(parseSourceLinksPayload("null")).toBeNull();
    });
});

describe("handleSourceLinkDrop", () => {
    it("ZotFlow Evo: Shift — one numbered footnote at the drop citing them all, without a page", async () => {
        state.evoFootnotes = true;
        const e = fakeEditor("see  here", { line: 0, ch: 4 });
        const evt = dropOf([item("AAAA"), item("BBBB")], { shiftKey: true });
        expect(handleSourceLinkDrop(evt, e.editor, info)).toBe(true);
        expect(evt.defaultPrevented).toBe(true);
        await vi.waitFor(() =>
            expect(e.doc).toBe("see [^zfcAAAA] here\n\n[^zfcAAAA]: [@aaaa; @bbbb]\n"),
        );
        expect(state.resolved.map((r) => r.format)).toEqual(["footnote", "footnote"]);
        // Right after a citation footnote: they join it.
        const j = fakeEditor("Text[^1] more\n\n[^1]: [@x, p. 2]", { line: 0, ch: 8 });
        handleSourceLinkDrop(dropOf([item("AAAA"), item("BBBB")], { shiftKey: true }), j.editor, info);
        await vi.waitFor(() => expect(j.doc).toBe("Text[^1] more\n\n[^1]: [@x, p. 2; @aaaa; @bbbb]"));
    });

    it("ZotFlow Evo: Shift on a drag with a citation of its own (the item tree): left to the citation formats", () => {
        state.evoFootnotes = true;
        const e = fakeEditor("x", { line: 0, ch: 1 });
        const evt = dropOf([item("AAAA")], { shiftKey: true }, '{"type":"zotflow-citation","libraryID":1,"key":"AAAA"}');
        expect(handleSourceLinkDrop(evt, e.editor, info)).toBe(false);
    });

    it("ZotFlow Evo: links and the Shift footnote go where the pointer is, not where the cursor was", async () => {
        const at = (e: ReturnType<typeof fakeEditor>) =>
            Object.assign(e.editor, { cm: { posAtCoords: (c: { x: number }) => c.x } });
        const e = fakeEditor("see  here", { line: 0, ch: 9 });
        at(e);
        handleSourceLinkDrop(dropOf([item("AAAA")], { clientX: 4, clientY: 1 }), e.editor, info);
        await vi.waitFor(() => expect(e.doc).toBe("see [[Source/@doe2024|from Notes/Reading.md]] here"));
        state.evoFootnotes = true;
        const f = fakeEditor("One. Two.", { line: 0, ch: 0 });
        at(f);
        handleSourceLinkDrop(dropOf([item("AAAA")], { shiftKey: true, clientX: 4, clientY: 1 }), f.editor, info);
        await vi.waitFor(() => expect(f.doc).toBe("One.[^zfcAAAA] Two.\n\n[^zfcAAAA]: [@aaaa]\n"));
    });

    it("leaves other drops, and drops with keys it has no use for, alone", () => {
        const e = fakeEditor("x", { line: 0, ch: 1 });
        expect(handleSourceLinkDrop(dropOf(undefined), e.editor, info)).toBe(false);
        const combos: Record<string, boolean>[] = [
            { shiftKey: true }, // footnotes off
            { ctrlKey: true, shiftKey: true },
            { altKey: true, ctrlKey: true },
            { altKey: true, shiftKey: true },
        ];
        for (const mods of combos) {
            const evt = dropOf([item("AAAA")], mods);
            expect(handleSourceLinkDrop(evt, e.editor, info)).toBe(false);
            expect(evt.defaultPrevented).toBe(false);
        }
        expect(e.doc).toBe("x");
    });

    it("ZotFlow Evo: Ctrl/Cmd — the same links with readable text", async () => {
        for (const mod of ["ctrlKey", "metaKey"]) {
            const e = fakeEditor("see  here", { line: 0, ch: 4 });
            const evt = dropOf([{ ...item("AAAA"), label: "Doe - 2024 - Things" }], { [mod]: true });
            expect(handleSourceLinkDrop(evt, e.editor, info)).toBe(true);
            await vi.waitFor(() => expect(e.doc).toBe("see [[Source/@doe2024|Doe - 2024 - Things]] here"));
        }
        // A note just made, not yet in the vault: linked by path, with the text.
        const f = fakeEditor("", { line: 0, ch: 0 });
        handleSourceLinkDrop(dropOf([{ ...item("NEWW"), label: "New - 2020 - It" }], { ctrlKey: true }), f.editor, info);
        await vi.waitFor(() => expect(f.doc).toBe("[[Source/@NEWW|New - 2020 - It]]"));
    });

    it("ZotFlow Evo: Alt — bibliography entries as plain text, one per line", async () => {
        const e = fakeEditor("- ", { line: 0, ch: 2 });
        const evt = dropOf([item("AAAA"), item("BBBB")], { altKey: true });
        expect(handleSourceLinkDrop(evt, e.editor, info)).toBe(true);
        expect(evt.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(e.doc).toBe("- Entry AAAA.\n- Entry BBBB."));
        expect(state.bibliography).toEqual([item("AAAA"), item("BBBB")]);
    });

    it("ZotFlow Evo: Ctrl or Alt on a drag with a citation of its own (the item tree): left to the citation formats", () => {
        const e = fakeEditor("x", { line: 0, ch: 1 });
        const cite = '{"type":"zotflow-citation","libraryID":1,"key":"AAAA"}';
        expect(handleSourceLinkDrop(dropOf([item("AAAA")], { altKey: true }, cite), e.editor, info)).toBe(false);
        expect(handleSourceLinkDrop(dropOf([item("AAAA")], { ctrlKey: true }, cite), e.editor, info)).toBe(false);
    });

    it("inserts one link at the cursor, written the way the vault writes links", async () => {
        const e = fakeEditor("see  here", { line: 0, ch: 4 });
        const evt = dropOf([item("AAAA")]);
        expect(handleSourceLinkDrop(evt, e.editor, info)).toBe(true);
        expect(evt.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(e.doc).not.toBe("see  here"));
        expect(e.doc).toBe("see [[Source/@doe2024|from Notes/Reading.md]] here");
        expect(state.ensured).toEqual([]);
    });

    it("several items in a list: each on a list line of its own, below the line dropped into", async () => {
        const e = fakeEditor("intro\n- \n- after", { line: 1, ch: 2 });
        handleSourceLinkDrop(dropOf([item("AAAA"), item("BBBB"), item("CCCC")]), e.editor, info);
        await vi.waitFor(() => expect(e.doc).toContain("poe1845"));
        expect(e.doc).toBe(
            [
                "intro",
                "- [[Source/@doe2024|from Notes/Reading.md]]",
                "- [[Source/@roe2021|from Notes/Reading.md]]",
                "- [[Source/@poe1845|from Notes/Reading.md]]",
                "- after",
            ].join("\n"),
        );
        // The cursor ends up behind the last link.
        expect(e.cursor).toEqual({ line: 3, ch: "- [[Source/@poe1845|from Notes/Reading.md]]".length });
    });

    it("dropped into the middle of a line: the first link there, the rest after the whole line", async () => {
        const e = fakeEditor("left right", { line: 0, ch: 5 });
        handleSourceLinkDrop(dropOf([item("AAAA"), item("BBBB")]), e.editor, info);
        await vi.waitFor(() => expect(e.doc).toContain("roe2021"));
        expect(e.doc).toBe(
            "left [[Source/@doe2024|from Notes/Reading.md]]right\n[[Source/@roe2021|from Notes/Reading.md]]",
        );
    });

    it("gives an item without a source note one, and links it by path until the vault knows the file", async () => {
        const e = fakeEditor("", { line: 0, ch: 0 });
        handleSourceLinkDrop(dropOf([item("NEW1")]), e.editor, info);
        await vi.waitFor(() => expect(e.doc).not.toBe(""));
        expect(state.ensured).toEqual(["NEW1"]);
        expect(e.doc).toBe("[[Source/@NEW1]]");
    });

    it("links what it can and says how many it could not", async () => {
        state.ensureFails = new Set(["BAD1", "BAD2"]);
        const e = fakeEditor("", { line: 0, ch: 0 });
        handleSourceLinkDrop(dropOf([item("BAD1"), item("AAAA"), item("BAD2")]), e.editor, info);
        await vi.waitFor(() => expect(state.notices).toHaveLength(1));
        await vi.waitFor(() => expect(e.doc).not.toBe(""));
        expect(e.doc).toBe("[[Source/@doe2024|from Notes/Reading.md]]");
        expect(state.notices[0]).toMatch(/^2 items/);
    });
});

describe("ZotFlow Evo: standalone files dropped (links made where the drag starts)", () => {
    const pdfLink = "[Paper](obsidian://zotflow?type=open-attachment&libraryID=1&key=PDF00001)";
    const imageEmbed = "![Fig](zotero://select/library/items/IMG00001)";
    const file = (key: string, link: string) => ({ libraryID: 1, key, link });

    it("a file's link goes in as it is, with no source note made for it", async () => {
        const e = fakeEditor("", { line: 0, ch: 0 });
        handleSourceLinkDrop(dropOf([file("PDF00001", pdfLink), item("AAAA"), file("IMG00001", imageEmbed)]), e.editor, info);
        await vi.waitFor(() => expect(e.doc).toContain("zotero://"));
        expect(e.doc).toBe(
            [pdfLink, "[[Source/@doe2024|from Notes/Reading.md]]", imageEmbed].join("\n"),
        );
        expect(state.ensured).toEqual([]);
    });

    it("parsed with its link; a link that is no string is dropped from the item", () => {
        expect(parseSourceLinksPayload(JSON.stringify({ type: "zotflow-source-links", items: [file("K", pdfLink)] }))?.items).toEqual([
            file("K", pdfLink),
        ]);
        expect(
            parseSourceLinksPayload(JSON.stringify({ type: "zotflow-source-links", items: [{ libraryID: 1, key: "K", link: 3 }] }))?.items,
        ).toEqual([{ libraryID: 1, key: "K" }]);
    });

    it("Shift or Alt with only files: their links, not a footnote or bibliography", async () => {
        state.evoFootnotes = true;
        for (const mods of [{ shiftKey: true }, { altKey: true }] as Record<string, boolean>[]) {
            const e = fakeEditor("", { line: 0, ch: 0 });
            expect(handleSourceLinkDrop(dropOf([file("PDF00001", pdfLink)], mods), e.editor, info)).toBe(true);
            await vi.waitFor(() => expect(e.doc).toBe(pdfLink));
        }
        expect(state.resolved).toEqual([]);
        expect(state.bibliography).toEqual([]);
    });

    it("Alt with items and files: the bibliography of the items alone", async () => {
        const e = fakeEditor("", { line: 0, ch: 0 });
        handleSourceLinkDrop(dropOf([file("PDF00001", pdfLink), item("AAAA")], { altKey: true }), e.editor, info);
        await vi.waitFor(() => expect(state.bibliography).toHaveLength(1));
        expect(state.bibliography).toEqual([item("AAAA")]);
    });
});

