/**
 * ZotFlow Evo: the ported Zotero translators (utils/zotero-translate) run on
 * the translators' own test cases (zotero/translators, `testCases`, kept in
 * tests/fixtures/zotero-translators/), and the recognizer's order of
 * lookups (Zotero's `_recognizePDF`) against a fake network.
 */
import fs from "node:fs";
import path from "node:path";

import { DOMParser as XmlDomParser, XMLSerializer as XmlDomSerializer } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";

import { importCrossrefUnixref } from "utils/zotero-translate/crossref-unixref";
import { itemFromCSLJSON } from "utils/zotero-translate/csl-json";
import { importDataciteJson, isDataciteJson } from "utils/zotero-translate/datacite-json";
import {
    finishSearchItem,
    itemToAPIJSON,
    newTranslatorItem,
} from "utils/zotero-translate/item-json";
import {
    RECOGNIZER_URL,
    recognizePdf,
    textPageCount,
} from "utils/zotero-translate/recognize";
import { arXivCategory, searchArxiv, searchDOI } from "utils/zotero-translate/search";
import { xpath, xpathText } from "utils/zotero-translate/xml";
import { capitalizeName, cleanAuthor, strToISO, trimInternal } from "utils/zotero-translate/zu";

import type { ApiJsonItem, TranslatorItem } from "utils/zotero-translate/item-json";
import type { Http } from "utils/zotero-translate/search";
import type { XmlParser } from "utils/zotero-translate/xml";

// The browser's XMLSerializer, as innerXml() uses it.
(globalThis as { XMLSerializer?: unknown }).XMLSerializer = XmlDomSerializer;
const parseXml: XmlParser = (text) =>
    new XmlDomParser().parseFromString(text, "application/xml");

const FIXTURES = path.resolve(import.meta.dirname, "../fixtures/zotero-translators");
interface TestCase {
    type: string;
    input: unknown;
    items: Record<string, unknown>[] | "multiple";
}
function cases(name: string): TestCase[] {
    return JSON.parse(fs.readFileSync(path.join(FIXTURES, name), "utf8")) as TestCase[];
}

/**
 * An item as the translator tester compares it: the type's own field
 * names (as Zotero saves them), no empty fields, creators in the tester's
 * shape, tags and notes by their text; attachments and the access date
 * aside.
 */
function comparable(items: ApiJsonItem[]): Record<string, unknown> {
    const [item, ...notes] = items;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item ?? {})) {
        if (["key", "version", "accessDate", "collections", "relations"].includes(k)) continue;
        if (v === "" || v === null || v === undefined) continue;
        if (k === "creators") {
            out.creators = (v as Record<string, string>[]).map((c) =>
                c.name !== undefined
                    ? { lastName: c.name, creatorType: c.creatorType, fieldMode: 1 }
                    : { firstName: c.firstName, lastName: c.lastName, creatorType: c.creatorType },
            );
        } else if (k === "tags") {
            out.tags = (v as { tag: string }[]).map((t) => t.tag).sort();
        } else out[k] = v;
    }
    out.notes = notes.map((n) => n.note);
    return out;
}
function expected(item: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
        if (["attachments", "seeAlso", "accessDate", "itemID"].includes(k)) continue;
        if (typeof v === "number") {
            out[k] = String(v);
            continue;
        }
        if (k === "creators") {
            out.creators = (v as Record<string, unknown>[]).map((c) =>
                c.fieldMode === 1 || c.firstName === undefined
                    ? { lastName: c.lastName, creatorType: c.creatorType, fieldMode: 1 }
                    : { firstName: c.firstName, lastName: c.lastName, creatorType: c.creatorType },
            );
        } else if (k === "tags") {
            out.tags = (v as ({ tag: string } | string)[])
                .map((t) => (typeof t === "string" ? t : t.tag))
                .sort();
        } else if (k === "notes") {
            out.notes = (v as ({ note: string } | string)[]).map((n) =>
                typeof n === "string" ? n : n.note,
            );
        } else out[k] = v;
    }
    out.notes ??= [];
    return out;
}

/**
 * Fields Zotero's schema has given these item types since the test cases
 * were recorded (schema v42 here): a DOI on every type, a publisher on
 * articles, a format on book sections. Where the case lacks such a field,
 * the port's value for it is set aside, and a DOI the case keeps in Extra
 * ("DOI: …", for types that had no DOI field) counts as the DOI field.
 */
const FIELDS_SINCE = ["DOI", "publisher", "format"];
function sameSchema(got: Record<string, unknown>, want: Record<string, unknown>) {
    const g = { ...got };
    const w = { ...want };
    const doiInExtra = typeof w.extra === "string" && /^DOI: (.+)$/.exec(w.extra);
    if (doiInExtra && g.DOI === doiInExtra[1] && !g.extra) {
        w.DOI = doiInExtra[1];
        delete w.extra;
    }
    for (const f of FIELDS_SINCE) if (!(f in w)) delete g[f];
    return { got: g, want: w };
}

describe("Zotero.Utilities ports", () => {
    it("cleanAuthor, as zotero/utilities' tests have it", () => {
        expect(cleanAuthor("Grisha Perelman", "author")).toEqual({
            firstName: "Grisha",
            lastName: "Perelman",
            creatorType: "author",
        });
        expect(cleanAuthor("Smith, J. R.", "author", true)).toEqual({
            firstName: "J. R.",
            lastName: "Smith",
            creatorType: "author",
        });
        expect(cleanAuthor("JR Smith", "editor").firstName).toBe("J. R.");
        expect(cleanAuthor("Jean-Paul Sartre", "author")).toEqual({
            firstName: "Jean-Paul",
            lastName: "Sartre",
            creatorType: "author",
        });
        expect(cleanAuthor("Plato", "author", true)).toEqual({
            firstName: undefined,
            lastName: "Plato",
            creatorType: "author",
        });
    });
    it("capitalizeName, trimInternal, strToISO", () => {
        expect(capitalizeName("JOHN")).toBe("John");
        expect(capitalizeName("O'NEAL")).toBe("O'Neal");
        expect(capitalizeName("GUTIÉRREZ-ALBILLA")).toBe("Gutiérrez-Albilla");
        expect(capitalizeName("John MacGregor O'NEILL")).toBe("John MacGregor O'Neill");
        expect(trimInternal("  a \n\t b  c ")).toBe("a b c");
        expect(strToISO("2002-11-11T16:11:49Z")).toBe("2002-11-11");
        expect(strToISO("1999")).toBe("1999");
        expect(strToISO("soon")).toBe(false);
    });
    it("xpath: steps, positions, attribute tests, unions in document order", () => {
        const doc = parseXml(
            '<r><a x="1"><b>one</b><c>two</c><b>three</b></a><a x="2"><c>four</c></a></r>',
        );
        expect(xpathText(doc, "r/a/b")).toBe("one, three");
        expect(xpathText(doc, "r/a[1]/b[2]")).toBe("three");
        expect(xpathText(doc, 'r/a[@x="2"]/c')).toBe("four");
        expect(xpathText(doc, "r/a/./@x")).toBe("1, 2");
        expect(xpathText(xpath(doc, "r/a")[0], "b | c")).toBe("one, two, three");
        expect(xpathText(doc, "//c")).toBe("two, four");
        expect(xpathText(doc, "r/z")).toBeNull();
    });
});

describe("itemToAPIJSON and the framework's finishing", () => {
    it("maps base fields, drops unknown and invalid ones, makes notes children", () => {
        const item = newTranslatorItem("bookSection");
        Object.assign(item, {
            title: "T",
            publicationTitle: "The Book",
            reportNumber: "9",
            nonsense: "x",
            pages: 12,
            empty: null,
        });
        item.creators.push(
            { firstName: "A", lastName: "B", creatorType: "editor" },
            { lastName: "Org", fieldMode: 1, creatorType: "nope" },
            { firstName: "", lastName: "" },
        );
        item.tags.push("t1", { tag: "t2" }, "");
        item.notes.push("n1", { note: "n2" });
        const [parent, ...notes] = itemToAPIJSON(item);
        expect(parent).toMatchObject({
            itemType: "bookSection",
            title: "T",
            bookTitle: "The Book",
            pages: "12",
            version: 0,
            creators: [
                { firstName: "A", lastName: "B", creatorType: "editor" },
                { name: "Org", creatorType: "author" },
            ],
            tags: [
                { tag: "t1", type: 1 },
                { tag: "t2", type: 1 },
            ],
        });
        expect(parent?.key).toMatch(/^[23456789ABCDEFGHIJKLMNPQRSTUVWXYZ]{8}$/);
        expect(parent).not.toHaveProperty("publicationTitle");
        expect(parent).not.toHaveProperty("reportNumber");
        expect(parent).not.toHaveProperty("nonsense");
        expect(notes).toEqual([
            { itemType: "note", parentItem: parent?.key, note: "n1" },
            { itemType: "note", parentItem: parent?.key, note: "n2" },
        ]);
    });
    it("an unknown type becomes a web page", () => {
        expect(itemToAPIJSON({ ...newTranslatorItem("nothing"), title: "x" })[0]?.itemType).toBe(
            "webpage",
        );
    });
    it("search items: library catalog, access date, a title required", () => {
        const now = new Date("2026-12-01T10:00:00.123Z");
        const done = finishSearchItem(
            { ...newTranslatorItem("journalArticle"), title: "T", url: "https://x", version: "2" },
            "arXiv.org",
            now,
        );
        expect(done).toMatchObject({
            libraryCatalog: "arXiv.org",
            accessDate: "2026-12-01T10:00:00Z",
            versionNumber: "2",
        });
        expect(done).not.toHaveProperty("version");
        expect(
            finishSearchItem({ ...newTranslatorItem("case"), caseName: "Roe" }, "X").title,
        ).toBe("Roe");
        expect(() => finishSearchItem(newTranslatorItem("book"), "X")).toThrow(/No title/);
    });
});

/** Run an import translator's own test cases through the port. */
function runCases(
    file: string,
    importer: (input: string) => TranslatorItem,
    skip: Record<number, string> = {},
) {
    const all = cases(file);
    all.forEach((c, i) => {
        const items = c.items;
        if (c.type !== "import" || items === "multiple" || items.length !== 1) return;
        const name = `${file} case ${i + 1}: ${(typeof items[0]?.title === "string" ? items[0].title : "").slice(0, 50)}`;
        if (skip[i]) {
            it.skip(`${name} (${skip[i]})`, () => {});
            return;
        }
        it(name, () => {
            const { got, want } = sameSchema(
                comparable(itemToAPIJSON(importer(String(c.input)))),
                expected(items[0] ?? {}),
            );
            expect(got).toEqual(want);
        });
    });
}

describe("Crossref Unixref XML, the translator's test cases", () => {
    runCases("crossref-unixref.json", (input) => importCrossrefUnixref(input, parseXml));
});

describe("Datacite JSON, the translator's test cases", () => {
    runCases("datacite-json.json", importDataciteJson);
    it("recognizes DataCite's JSON as DOI Content Negotiation does", () => {
        for (const c of cases("datacite-json.json")) expect(isDataciteJson(String(c.input))).toBe(true);
    });
});

describe("CSL JSON, the translator's test case", () => {
    runCases("csl-json.json", (input) => {
        const parsed = JSON.parse(input) as Record<string, unknown>[];
        return itemFromCSLJSON(parsed[0] as Record<string, unknown>);
    });
});

/** A network of canned answers; each request is recorded. */
function fakeHttp(routes: Record<string, { status?: number; text: string } | (() => never)>) {
    const calls: { url: string; method: string; body?: string }[] = [];
    const http: Http = async (url, init) => {
        calls.push({ url, method: init?.method ?? "GET", body: init?.body });
        for (const [prefix, answer] of Object.entries(routes)) {
            if (!url.startsWith(prefix)) continue;
            if (typeof answer === "function") return answer();
            return { status: answer.status ?? 200, text: answer.text };
        }
        return { status: 404, text: "" };
    };
    return { http, calls };
}

const arxivAtom = fs.readFileSync(path.join(FIXTURES, "arxiv-math-0211159.xml"), "utf8");
const crossrefCase = cases("crossref-unixref.json").find(
    (c) => c.items !== "multiple" && c.items[0]?.itemType === "journalArticle",
);

describe("search translators", () => {
    it("arXiv.org: the translator's search test (math/0211159), from a saved API answer", async () => {
        const { http, calls } = fakeHttp({ "https://export.arxiv.org/api/query": { text: arxivAtom } });
        const item = await searchArxiv("math/0211159", { http, parseXml });
        expect(calls[0]?.url).toBe(
            "https://export.arxiv.org/api/query?id_list=math%2F0211159&max_results=1",
        );
        const want = cases("arxiv.json")[0]?.items;
        expect(Array.isArray(want)).toBe(true);
        const got = comparable(itemToAPIJSON(item!));
        expect(got).toEqual(expected((want as Record<string, unknown>[])[0] ?? {}));
    });
    it("arXiv categories as the translator names them", () => {
        expect(arXivCategory("math.DG")).toBe("Mathematics - Differential Geometry");
        expect(arXivCategory("hep-th")).toBe("High Energy Physics - Theory");
        expect(arXivCategory("math.NOPE")).toBeUndefined();
    });
    it("DOI Content Negotiation: asks doi.org, reads Crossref's answer, names the catalog", async () => {
        const { http, calls } = fakeHttp({
            "https://doi.org/": { text: String(crossrefCase?.input) },
        });
        const item = await searchDOI("https://doi.org/10.1000/xyz", { http, parseXml });
        expect(calls[0]?.url).toBe("https://doi.org/10.1000%2Fxyz");
        expect(item?.libraryCatalog).toBe("DOI.org (Crossref)");
        expect(item?.itemType).toBe("journalArticle");
    });
    it("DOI Content Negotiation: DataCite and CSL-JSON answers", async () => {
        const datacite = String(cases("datacite-json.json")[0]?.input);
        const a = await searchDOI("10.1234/a", { http: fakeHttp({ "https://doi.org/": { text: datacite } }).http, parseXml });
        expect(a?.libraryCatalog).toBe("DOI.org (Datacite)");
        const csl = JSON.stringify({ type: "article-journal", title: "C", issued: { "date-parts": [[2020, 3, 4]] } });
        const b = await searchDOI("10.1234/b", { http: fakeHttp({ "https://doi.org/": { text: csl } }).http, parseXml });
        expect(b).toMatchObject({ libraryCatalog: "DOI.org (CSL JSON)", title: "C", date: "March 4, 2020" });
    });
    it("a DOI that doi.org does not know gives null", async () => {
        const { http } = fakeHttp({});
        expect(await searchDOI("10.1234/none", { http, parseXml })).toBeNull();
        expect(await searchDOI("no doi here", { http, parseXml })).toBeNull();
    });
});

describe("recognizePdf: Zotero's order of lookups", () => {
    const data = { pages: [[600, 800, [["word"]]]], metadata: {}, totalPages: 1, fileName: "a.pdf" };
    const recognizer = (answer: object) => ({ text: JSON.stringify(answer) });

    it("a PDF without text is not sent", async () => {
        const { http, calls } = fakeHttp({});
        const out = await recognizePdf({ pages: [[1, 1, []]] }, { http, parseXml });
        expect(out).toEqual({ status: "no-text" });
        expect(calls).toHaveLength(0);
        expect(textPageCount(data)).toBe(1);
    });
    it("posts the data as JSON to Zotero's recognizer", async () => {
        const { http, calls } = fakeHttp({ [RECOGNIZER_URL]: recognizer({}) });
        await recognizePdf(data, { http, parseXml });
        expect(calls[0]).toMatchObject({
            url: "https://services.zotero.org/recognizer/recognize",
            method: "POST",
        });
        expect(JSON.parse(calls[0]?.body ?? "")).toEqual(data);
    });
    it("arXiv first; abstract and language from the recognizer when missing", async () => {
        const { http } = fakeHttp({
            [RECOGNIZER_URL]: recognizer({ arxiv: "math/0211159", doi: "10.1234/x", language: "en", title: "R" }),
            "https://export.arxiv.org/": { text: arxivAtom },
        });
        const out = await recognizePdf(data, { http, parseXml });
        expect(out.status === "recognized" && out.via).toBe("arXiv");
        if (out.status !== "recognized") return;
        expect(out.items[0]).toMatchObject({ itemType: "preprint", language: "en" });
        expect(out.items[1]).toMatchObject({ itemType: "note", note: "Comment: 39 pages" });
    });
    it("a failed arXiv lookup falls through to the DOI", async () => {
        const { http } = fakeHttp({
            [RECOGNIZER_URL]: recognizer({ arxiv: "0000.0000", doi: "10.1234/x", abstract: "Abs" }),
            "https://doi.org/": { text: String(crossrefCase?.input) },
        });
        const out = await recognizePdf(data, { http, parseXml });
        expect(out.status === "recognized" && out.via).toBe("DOI");
    });
    it("then the ISBN, then the recognizer's own answer", async () => {
        const answer = {
            isbn: "9780262533287",
            title: "Recognized",
            type: "book-chapter",
            authors: [{ firstName: "Ada", lastName: "Lovelace" }],
            year: "1843",
            container: "Notes",
            publisher: "Taylor",
            issue: "3",
        };
        const { http } = fakeHttp({ [RECOGNIZER_URL]: recognizer(answer) });
        const book = { ...newTranslatorItem("book"), title: "From ISBN" };
        const viaIsbn = await recognizePdf(data, { http, parseXml, lookupIsbn: async () => book });
        expect(viaIsbn.status === "recognized" && viaIsbn.via).toBe("ISBN");

        const own = await recognizePdf(data, { http, parseXml, lookupIsbn: async () => null });
        expect(own.status === "recognized" && own.via).toBe("recognizer");
        if (own.status !== "recognized") return;
        expect(own.items[0]).toMatchObject({
            itemType: "bookSection",
            title: "Recognized",
            date: "1843",
            bookTitle: "Notes",
            publisher: "Taylor",
            libraryCatalog: "Zotero",
            creators: [{ firstName: "Ada", lastName: "Lovelace", creatorType: "author" }],
        });
        // An issue is only set on journal articles.
        expect(own.items[0]).not.toHaveProperty("issue");
    });
    it("nothing usable: no match; a recognizer error throws", async () => {
        const none = await recognizePdf(data, { http: fakeHttp({ [RECOGNIZER_URL]: recognizer({}) }).http, parseXml });
        expect(none).toEqual({ status: "no-match" });
        await expect(
            recognizePdf(data, { http: fakeHttp({ [RECOGNIZER_URL]: { status: 500, text: "" } }).http, parseXml }),
        ).rejects.toThrow(/500/);
    });
});
