/**
 * ZotFlow Evo: port of Zotero's "Retrieve Metadata for PDF"
 * (`Zotero.RecognizeDocument`, zotero/zotero
 * chrome/content/zotero/xpcom/recognizeDocument.js, `_recognizePDF` and
 * `_query`, AGPL-3.0): the PDF's recognizer data (from the Document Worker's
 * `getRecognizerData`, as Zotero gets it) goes to Zotero's recognizer
 * service; its answer is looked up by arXiv ID, then DOI, then ISBN, else
 * made into an item from the answer itself. Each lookup that fails falls
 * through to the next, as in Zotero.
 *
 * Differences: the ISBN lookup is ZotFlow's own (`lookupIsbn`: Open
 * Library, then Google Books) where Zotero runs its ISBN search translators
 * (Library of Congress, K10plus, …, which need its MARC import); EPUBs are
 * not recognized. No I/O here: requests go through `deps`.
 */
import { itemToAPIJSON, newTranslatorItem } from "utils/zotero-translate/item-json";
import { searchArxiv, searchDOI } from "utils/zotero-translate/search";

import type { ApiJsonItem, TranslatorItem } from "utils/zotero-translate/item-json";
import type { SearchDeps } from "utils/zotero-translate/search";

/** Zotero's `ZOTERO_CONFIG.SERVICES_URL` + "recognizer/". */
export const RECOGNIZER_URL = "https://services.zotero.org/recognizer/";

/** What the Document Worker's `getRecognizerData` gives, with the file's name. */
export interface RecognizerData {
    metadata?: Record<string, string>;
    totalPages?: number;
    pages: unknown[];
    fileName?: string;
    [key: string]: unknown;
}

/** The recognizer service's answer (the fields `_recognizePDF` reads). */
export interface RecognizerAnswer {
    arxiv?: string;
    doi?: string;
    isbn?: string;
    title?: string;
    type?: string;
    authors?: { firstName?: string; lastName?: string }[];
    abstract?: string;
    year?: string;
    pages?: string;
    volume?: string;
    url?: string;
    language?: string;
    issue?: string;
    container?: string;
    publisher?: string;
}

export interface RecognizeDeps extends SearchDeps {
    /** A book for an ISBN, as a translator item, or null. */
    lookupIsbn?: (isbn: string) => Promise<TranslatorItem | null>;
}

export type RecognizeOutcome =
    | {
          status: "recognized";
          /** The parent item first (its `key` set), then its notes. */
          items: ApiJsonItem[];
          via: "arXiv" | "DOI" | "ISBN" | "recognizer";
      }
    /** "No matching references found." (`recognizePDF.noMatches`) */
    | { status: "no-match" }
    /** "PDF does not contain OCRed text." (`recognizePDF.noOCR`) */
    | { status: "no-text" };

/** Pages with text (`page[2].length`), as Zotero counts them. */
export function textPageCount(data: RecognizerData): number {
    let n = 0;
    for (const page of data.pages ?? []) {
        const words = Array.isArray(page) ? (page[2] as unknown) : undefined;
        if ((Array.isArray(words) || typeof words === "string") && words.length) n++;
    }
    return n;
}

/** `_query()`: POST the data to the recognizer; its parsed answer. Throws when it does not answer 200. */
export async function queryRecognizer(
    data: RecognizerData,
    deps: SearchDeps,
): Promise<RecognizerAnswer | null> {
    const res = await deps.http(RECOGNIZER_URL + "recognize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
    });
    if (res.status !== 200) throw new Error(`The recognizer answered ${res.status}.`);
    return JSON.parse(res.text) as RecognizerAnswer | null;
}

/** "if (!newItem.abstractNote && res.abstract) …" for each identifier lookup. */
function supplement(item: TranslatorItem, res: RecognizerAnswer): TranslatorItem {
    if (!item.abstractNote && res.abstract) item.abstractNote = res.abstract;
    if (!item.language && res.language) item.language = res.language;
    return item;
}

/** The item Zotero makes from the recognizer's own answer (`res.title`). */
export function itemFromAnswer(res: RecognizerAnswer): TranslatorItem {
    const type = res.type === "book-chapter" ? "bookSection" : "journalArticle";
    const item = newTranslatorItem(type);
    item.title = res.title;
    for (const author of res.authors ?? [])
        item.creators.push({
            firstName: author.firstName,
            lastName: author.lastName,
            creatorType: "author",
        });
    if (res.abstract) item.abstractNote = res.abstract;
    if (res.year) item.date = res.year;
    if (res.pages) item.pages = res.pages;
    if (res.volume) item.volume = res.volume;
    if (res.url) item.url = res.url;
    if (res.language) item.language = res.language;
    if (type === "journalArticle") {
        if (res.issue) item.issue = res.issue;
        // Zotero: `if (res.ISSN) newItem.setField('issn', res.issn)`, a field that
        // does not exist under a key the service does not send; left out.
        if (res.container) item.publicationTitle = res.container;
    } else {
        if (res.container) item.bookTitle = res.container;
        if (res.publisher) item.publisher = res.publisher;
    }
    item.libraryCatalog = "Zotero";
    return item;
}

/** `_recognizePDF()` from the recognizer data on. */
export async function recognizePdf(
    data: RecognizerData,
    deps: RecognizeDeps,
): Promise<RecognizeOutcome> {
    if (!textPageCount(data)) return { status: "no-text" };
    const res = await queryRecognizer(data, deps);
    if (!res) return { status: "no-match" };
    const done = (item: TranslatorItem, via: "arXiv" | "DOI" | "ISBN" | "recognizer") => ({
        status: "recognized" as const,
        items: itemToAPIJSON(item, deps.now),
        via,
    });

    if (res.arxiv) {
        const item = await searchArxiv(res.arxiv, deps);
        if (item) return done(supplement(item, res), "arXiv");
    }
    if (res.doi) {
        const item = await searchDOI(res.doi, deps);
        if (item) return done(supplement(item, res), "DOI");
    }
    if (res.isbn && deps.lookupIsbn) {
        try {
            const item = await deps.lookupIsbn(res.isbn);
            if (item) return done(supplement(item, res), "ISBN");
        } catch {
            // The next way.
        }
    }
    if (res.title) return done(itemFromAnswer(res), "recognizer");
    return { status: "no-match" };
}
