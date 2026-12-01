/**
 * ZotFlow Evo: Zotero's search translators for the identifiers the PDF
 * recognizer finds, ported (zotero/translators, AGPL-3.0):
 * - "DOI Content Negotiation" (b28d0d42-8549-4c6d-83fc-8382874a5cb9): doi.org
 *   answers with Crossref's Unixref, DataCite's JSON or CSL-JSON, each read by
 *   the import translator Zotero uses for it;
 * - "arXiv.org" (ecddda2e-4fc6-4aea-9f17-ef3b56d7377a), search part: the
 *   arXiv API's Atom entry, completed from the DOI when it has one.
 * A search translator that finds nothing, or fails, gives null (Zotero then
 * tries the next identifier). Requests go through `http` (Obsidian's
 * requestUrl in the plugin).
 */
import { ARXIV_CATEGORIES } from "utils/zotero-translate/arxiv-categories";
import { importCrossrefUnixref } from "utils/zotero-translate/crossref-unixref";
import { itemFromCSLJSON } from "utils/zotero-translate/csl-json";
import { importDataciteJson, isDataciteJson } from "utils/zotero-translate/datacite-json";
import { finishSearchItem, newTranslatorItem } from "utils/zotero-translate/item-json";
import { cleanAuthor, cleanDOI, strToISO, trimInternal } from "utils/zotero-translate/zu";
import { xpath } from "utils/zotero-translate/xml";

import type { CslItem } from "utils/zotero-translate/csl-json";
import type { TranslatorItem } from "utils/zotero-translate/item-json";
import type { XmlParser } from "utils/zotero-translate/xml";

export interface HttpAnswer {
    status: number;
    text: string;
}
export type Http = (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<HttpAnswer>;

export interface SearchDeps {
    http: Http;
    parseXml: XmlParser;
    now?: Date;
}

/** `requestText()`: the body of a 2xx answer, else an error (as translators see it). */
async function requestText(deps: SearchDeps, url: string, headers?: Record<string, string>) {
    const res = await deps.http(url, { headers });
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.text;
}

/** Control characters from a bad encoding, as "DOI Content Negotiation" mends them for CSL-JSON. */
function mendControlCharacters(item: TranslatorItem): void {
    for (const [field, value] of Object.entries(item)) {
        if (typeof value !== "string" || !/[\u007F-\u009F]/.test(value)) continue;
        const escaped = value.replace(
            /[^0-9A-Za-z ]/g,
            (c) => "%" + c.charCodeAt(0).toString(16),
        );
        try {
            item[field] = decodeURIComponent(escaped);
        } catch {
            // As it was.
        }
    }
}

/** "DOI Content Negotiation" `processDOI()`: the DOI's record, as an item (before the framework finishes it). */
async function processDOI(doi: string, deps: SearchDeps): Promise<TranslatorItem | null> {
    const response = await requestText(deps, `https://doi.org/${encodeURIComponent(doi)}`, {
        Accept: "application/vnd.datacite.datacite+json, application/vnd.crossref.unixref+xml, application/vnd.citationstyles.csl+json",
    });
    if (!response) return null;
    if (response.includes("<crossref")) {
        const item = importCrossrefUnixref(response, deps.parseXml);
        item.libraryCatalog = "DOI.org (Crossref)";
        return item;
    }
    if (isDataciteJson(response)) {
        const item = importDataciteJson(response);
        item.libraryCatalog = "DOI.org (Datacite)";
        return item;
    }
    // CSL-JSON ("CSL JSON" import: the first record; a record without a type is an article).
    const parsed = JSON.parse(response) as CslItem | CslItem[];
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!first) return null;
    const item = itemFromCSLJSON({ ...first, type: first.type || "article" });
    item.libraryCatalog = "DOI.org (CSL JSON)";
    mendControlCharacters(item);
    return item;
}

/** A DOI search (`translate.setIdentifier({ DOI })`): the item, or null. */
export async function searchDOI(doi: string, deps: SearchDeps): Promise<TranslatorItem | null> {
    const clean = cleanDOI(doi);
    if (!clean) return null;
    try {
        const item = await processDOI(clean, deps);
        return item ? finishSearchItem(item, "DOI Content Negotiation", deps.now) : null;
    } catch {
        return null;
    }
}

/**
 * A category's tag, as the translator makes it ("Mathematics - Differential
 * Geometry"). Unlike the translator, a sub-category missing from its table
 * gives no tag rather than "Mathematics - undefined".
 */
export function arXivCategory(term: string): string | undefined {
    const main = term.split(".")[0] ?? term;
    if (main !== term && ARXIV_CATEGORIES[main]) {
        const sub = ARXIV_CATEGORIES[term];
        return sub ? ARXIV_CATEGORIES[main] + " - " + sub : undefined;
    }
    return ARXIV_CATEGORIES[term];
}

function firstText(node: Node, name: string): string {
    return xpath(node, `.//${name}`)[0]?.textContent ?? "";
}

/** "arXiv.org" `parseSingleEntry()`. */
async function parseSingleEntry(entry: Element, deps: SearchDeps): Promise<TranslatorItem> {
    const newItem = newTranslatorItem("preprint");
    newItem.title = trimInternal(firstText(entry, "title"));
    newItem.date = strToISO(firstText(entry, "updated"));
    for (const node of xpath(entry, "author/name"))
        newItem.creators.push(cleanAuthor(node.textContent ?? "", "author", false));
    newItem.abstractNote = trimInternal(firstText(entry, "summary"));
    for (const comment of xpath(entry, ".//comment"))
        newItem.notes.push({ note: `Comment: ${trimInternal(comment.textContent ?? "")}` });
    for (const el of xpath(entry, ".//category")) {
        const name = arXivCategory((el as Element).getAttribute("term") ?? "");
        if (name) newItem.tags.push(name);
    }

    const versionedArXivURL = firstText(entry, "id");
    const arxivURL = versionedArXivURL.replace(/v\d+/, "");
    const doi = firstText(entry, "doi");
    if (doi) newItem.DOI = doi;
    newItem.url = arxivURL;
    const articleID = /\/abs\/(.+)$/.exec(arxivURL)?.[1] ?? "";
    let articleField =
        (xpath(entry, ".//primary_category")[0] as Element | undefined)?.getAttribute("term") ?? "";
    if (articleField) articleField = "[" + articleField + "]";
    if (articleID && articleID.includes("/")) newItem.extra = "arXiv:" + articleID;
    else if (articleField) newItem.extra = "arXiv:" + articleID + " " + articleField;
    else newItem.extra = "arXiv:" + articleID;
    // (Attachments "Preprint PDF" and "Snapshot": the recognizer saves none.)

    if (newItem.DOI) {
        // Publication data for a published article, from its DOI.
        const item = await (async () => {
            try {
                const found = await processDOI(String(newItem.DOI), deps);
                return found ? finishSearchItem(found, "DOI Content Negotiation", deps.now) : null;
            } catch {
                return null;
            }
        })();
        if (item) {
            newItem.itemType = item.itemType;
            newItem.volume = item.volume;
            newItem.issue = item.issue;
            newItem.pages = item.pages;
            newItem.date = item.date;
            newItem.ISSN = item.ISSN;
            if (item.publicationTitle) {
                newItem.publicationTitle = item.publicationTitle;
                newItem.journalAbbreviation = item.journalAbbreviation;
            }
        }
    } else {
        newItem.publisher = "arXiv";
        newItem.number = "arXiv:" + articleID;
        newItem.DOI = "10.48550/arXiv." + articleID;
        newItem.archiveID = "arXiv:" + articleID;
    }
    return newItem;
}

/** An arXiv search (`translate.setIdentifier({ arXiv })`): the item, or null. */
export async function searchArxiv(id: string, deps: SearchDeps): Promise<TranslatorItem | null> {
    try {
        const text = await requestText(
            deps,
            `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}&max_results=1`,
        );
        const doc = deps.parseXml(text);
        const entry = xpath(doc, "feed/entry")[0] as Element | undefined;
        if (!entry) return null;
        const item = await parseSingleEntry(entry, deps);
        return finishSearchItem(item, "arXiv.org", deps.now);
    } catch {
        return null;
    }
}
