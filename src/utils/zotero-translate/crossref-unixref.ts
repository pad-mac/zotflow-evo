/**
 * ZotFlow Evo: port of Zotero's "Crossref Unixref XML" import translator
 * (zotero/translators, translatorID 93514073-b541-4e02-9180-c36d2f3bb401,
 * AGPL-3.0): a Crossref record from doi.org as a translator item. The code
 * follows the translator line by line; `ZU.*` are the ports in
 * `zotero-translate/zu` and `zotero-translate/xml`. No I/O here.
 */
import { newTranslatorItem, fieldIsValidForType } from "utils/zotero-translate/item-json";
import { capitalizeName, trimInternal } from "utils/zotero-translate/zu";
import { innerXml, xpath, xpathText } from "utils/zotero-translate/xml";

import type { TranslatorItem } from "utils/zotero-translate/item-json";
import type { XmlParser } from "utils/zotero-translate/xml";

function innerXML(n: Node): string {
    const escaped: Record<string, string> = {
        "&amp;": "&",
        "&quot;": '"',
        "&lt;": "<",
        "&gt;": ">",
    };
    return innerXml(n)
        .replace(/\n/g, "")
        .replace(/(&quot;|&lt;|&gt;|&amp;)/g, (str: string) => escaped[str] ?? str);
}

const supportedMarkup = ["i", "b", "sub", "sup", "span", "sc"];
const transformMarkup: Record<string, { open: string; close: string }> = {
    scp: { open: '<span style="font-variant:small-caps;">', close: "</span>" },
};
function removeUnsupportedMarkup(text: string): string {
    return text
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/<(\/?)(\w+)[^<>]*>/gi, (m: string, close: string, name: string) => {
            if (supportedMarkup.includes(name.toLowerCase())) return m;
            const newMarkup = transformMarkup[name.toLowerCase()];
            if (newMarkup) return close ? newMarkup.close : newMarkup.open;
            return "";
        });
}

function fixAuthorCapitalization(string: string | null): string | undefined {
    // The translator prefers ZU.capitalizeName when it is there (it is).
    return string === null ? undefined : capitalizeName(string);
}

function parseCreators(
    node: Node[] | Node,
    item: TranslatorItem,
    typeOverrideMap?: Record<string, string | null> | string,
): void {
    let contributors = xpath(node, "contributors/organization | contributors/person_name");
    if (!contributors.length) contributors = xpath(node, "organization | person_name");
    for (const contributor of contributors) {
        const creatorXML = contributor as Element;
        const creator: TranslatorItem["creators"][number] = {};
        const role = creatorXML.getAttribute("contributor_role") ?? "";
        if (
            typeof typeOverrideMap === "object" &&
            typeOverrideMap[role] !== undefined
        ) {
            creator.creatorType = typeOverrideMap[role] ?? undefined;
        } else if (role === "author" || role === "editor" || role === "translator") {
            creator.creatorType = role;
        } else {
            creator.creatorType = "contributor";
        }
        if (!creator.creatorType) continue;

        const name = creatorXML.localName || creatorXML.nodeName;
        if (name === "organization") {
            creator.fieldMode = 1;
            creator.lastName = creatorXML.textContent ?? "";
        } else if (name === "person_name") {
            creator.firstName = fixAuthorCapitalization(xpathText(creatorXML, "given_name"));
            creator.lastName = fixAuthorCapitalization(xpathText(creatorXML, "surname"));
            if (!creator.firstName) creator.fieldMode = 1;
        }
        item.creators.push(creator);
    }
}

function parseDate(pubDateNode: Node[]): string | null {
    const first = pubDateNode[0];
    if (!first) return null;
    const year = xpathText(first, "year");
    const month = xpathText(first, "month");
    const day = xpathText(first, "day");
    if (!year) return null;
    if (month) return day ? year + "-" + month + "-" + day : month + "/" + year;
    return year;
}

/** `decodeURIComponent(escape(s))`: UTF-8 read as Latin-1, read again as UTF-8. */
function redecodeUtf8(s: string): string {
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c > 0xff) throw new URIError("not Latin-1");
        bytes[i] = c;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** `doImport()`: the record as an item; throws Crossref's error message for an error record. */
export function importCrossrefUnixref(text: string, parse: XmlParser): TranslatorItem {
    const doc = parse(text);
    const doiRecord = xpath(doc, "//doi_records/doi_record");
    const errorString = xpathText(doiRecord, "crossref/error");
    if (errorString !== null) throw new Error(errorString);

    let item: TranslatorItem;
    let itemXML: Node[];
    let refXML: Node[] | undefined;
    let metadataXML: Node[] | undefined;
    let seriesXML: Node[] | undefined;

    if ((itemXML = xpath(doiRecord, "crossref/journal")).length) {
        item = newTranslatorItem("journalArticle");
        refXML = xpath(itemXML, "journal_article");
        metadataXML = xpath(itemXML, "journal_metadata");
        item.publicationTitle = xpathText(metadataXML, "full_title[1]");
        item.journalAbbreviation = xpathText(metadataXML, "abbrev_title[1]");
        item.volume = xpathText(itemXML, "journal_issue/journal_volume/volume");
        item.issue = xpathText(itemXML, "journal_issue/journal_volume/issue");
        // Sometimes <issue> is not inside the volume (10.1007/BF00938486).
        if (!item.issue) item.issue = xpathText(itemXML, "journal_issue/issue");
    } else if ((itemXML = xpath(doiRecord, "crossref/report-paper")).length) {
        item = newTranslatorItem("report");
        refXML = xpath(itemXML, "report-paper_metadata");
        if (refXML.length === 0) {
            refXML = xpath(itemXML, "report-paper_series_metadata");
            seriesXML = xpath(refXML, "series_metadata");
        }
        metadataXML = refXML;
        item.reportNumber = xpathText(refXML, "publisher_item/item_number");
        if (!item.reportNumber) item.reportNumber = xpathText(refXML, "volume");
        item.institution = xpathText(refXML, "publisher/publisher_name");
        item.place = xpathText(refXML, "publisher/publisher_place");
    } else if ((itemXML = xpath(doiRecord, "crossref/book")).length) {
        const componentType = xpathText(itemXML[0], "content_item/@component_type");
        // A content_item only when the DOI is for a part of the book.
        if (componentType) {
            item = newTranslatorItem("bookSection");
            refXML = xpath(itemXML, "content_item");
            metadataXML = xpath(itemXML, "book_metadata");
            if (!metadataXML.length) metadataXML = xpath(itemXML, "book_series_metadata");
            if (!metadataXML.length) metadataXML = xpath(itemXML, "book_set_metadata");
            item.bookTitle =
                xpathText(metadataXML, "titles[1]/title[1]") ||
                xpathText(metadataXML, "series_metadata/titles[1]/title[1]");
            seriesXML = xpath(metadataXML, "series_metadata");
            // The book's authors.
            parseCreators(metadataXML, item, { author: "bookAuthor" });
        } else {
            item = newTranslatorItem("book");
            refXML = xpath(itemXML, "book_metadata");
            if (!refXML.length) refXML = xpath(itemXML, "book_series_metadata");
            if (!refXML.length) refXML = xpath(itemXML, "book_set_metadata");
            metadataXML = refXML;
            seriesXML = xpath(refXML, "series_metadata");
        }
        item.place = xpathText(metadataXML, "publisher/publisher_place");
    } else if ((itemXML = xpath(doiRecord, "crossref/standard")).length) {
        item = newTranslatorItem("standard");
        refXML = xpath(itemXML, "standard_metadata");
        metadataXML = xpath(itemXML, "standard_metadata");
    } else if ((itemXML = xpath(doiRecord, "crossref/conference")).length) {
        item = newTranslatorItem("conferencePaper");
        refXML = xpath(itemXML, "conference_paper");
        metadataXML = xpath(itemXML, "proceedings_metadata");
        seriesXML = xpath(metadataXML, "proceedings_metadata");
        item.publicationTitle = xpathText(metadataXML, "proceedings_title");
        item.place = xpathText(itemXML, "event_metadata/conference_location");
        item.conferenceName = xpathText(itemXML, "event_metadata/conference_name");
    } else if ((itemXML = xpath(doiRecord, "crossref/database")).length) {
        item = newTranslatorItem("dataset");
        refXML = xpath(itemXML, "dataset");
        metadataXML = xpath(itemXML, "database_metadata");
        let pubDate = xpath(refXML, "database_date/publication_date");
        if (!pubDate.length) pubDate = xpath(metadataXML, "database_date/publication_date");
        item.date = parseDate(pubDate);
        if (!xpathText(refXML, "contributors")) parseCreators(metadataXML, item);
        if (!xpathText(metadataXML, "publisher"))
            item.institution = xpathText(metadataXML, "institution/institution_name");
    } else if ((itemXML = xpath(doiRecord, "crossref/dissertation")).length) {
        item = newTranslatorItem("thesis");
        item.date = parseDate(xpath(itemXML, "approval_date[1]"));
        item.university = xpathText(itemXML, "institution/institution_name");
        item.place = xpathText(itemXML, "institution/institution_place");
        const type = xpathText(itemXML, "degree");
        if (type) item.thesisType = type.replace(/\(.+\)/, "");
    } else if ((itemXML = xpath(doiRecord, "crossref/posted_content")).length) {
        const type = xpathText(itemXML, "./@type");
        if (type === "preprint") {
            item = newTranslatorItem("preprint");
            item.repository = xpathText(itemXML, "group_title");
        } else {
            item = newTranslatorItem("blogPost");
            item.blogTitle = xpathText(itemXML, "institution/institution_name");
        }
        item.date = parseDate(xpath(itemXML, "posted_date"));
    } else if ((itemXML = xpath(doiRecord, "crossref/peer_review")).length) {
        item = newTranslatorItem("manuscript");
        item.date = parseDate(xpath(itemXML, "reviewed_date"));
        // As in the translator: ZU.xpath() returns an array, which is always truthy.
        item.creators.push({ lastName: "Anonymous Reviewer", fieldMode: 1, creatorType: "author" });
        item.type = "peer review";
        const reviewOf = xpathText(itemXML, "//related_item/inter_work_relation");
        if (reviewOf) {
            const identifierType = xpathText(
                itemXML,
                "//related_item/inter_work_relation/@identifier-type",
            );
            let identifier: string;
            if (identifierType === "doi")
                identifier = `<a href="https://doi.org/${reviewOf}">https://doi.org/${reviewOf}</a>`;
            else if (identifierType === "url")
                identifier = `<a href="${reviewOf}">${reviewOf}</a>`;
            else identifier = reviewOf;
            item.notes.push("Review of " + identifier);
        }
    } else {
        item = newTranslatorItem("document");
    }

    if (!refXML || !refXML.length) refXML = itemXML;
    if (!metadataXML || !metadataXML.length) metadataXML = refXML;

    item.abstractNote = xpathText(refXML, "description|abstract");
    item.language = xpathText(metadataXML, "./@language");
    item.ISBN = xpathText(metadataXML, "isbn");
    item.ISSN = xpathText(metadataXML, "issn");
    item.publisher = xpathText(metadataXML, "publisher/publisher_name");
    item.edition = xpathText(metadataXML, "edition_number");
    if (!item.volume) item.volume = xpathText(metadataXML, "volume");

    parseCreators(refXML, item, item.itemType === "bookSection" ? { editor: null } : "author");

    if (seriesXML && seriesXML.length) {
        parseCreators(seriesXML, item, { editor: "seriesEditor" });
        item.series = xpathText(seriesXML, "titles[1]/title[1]");
        item.seriesNumber = xpathText(seriesXML, "series_number");
        item.reportType = xpathText(seriesXML, "titles[1]/title[1]");
    }
    // Article before journal metadata, print before other dates.
    let pubDateNode = xpath(refXML, 'publication_date[@media_type="print"]');
    if (!pubDateNode.length) pubDateNode = xpath(refXML, "publication_date");
    if (!pubDateNode.length) pubDateNode = xpath(metadataXML, 'publication_date[@media_type="print"]');
    if (!pubDateNode.length) pubDateNode = xpath(metadataXML, "publication_date");
    if (pubDateNode.length) item.date = parseDate(pubDateNode);

    const pages = xpath(refXML, "pages[1]");
    if (pages.length) {
        item.pages = xpathText(pages, "first_page[1]");
        const lastPage = xpathText(pages, "last_page[1]");
        if (lastPage) item.pages = String(item.pages) + "-" + lastPage;
    } else {
        // The article number instead.
        item.pages = xpathText(refXML, "publisher_item/item_number");
    }

    item.DOI = xpathText(refXML, "doi_data/doi");
    // The DOI to Extra for types without the field.
    const doi = typeof item.DOI === "string" ? item.DOI : "";
    if (doi && !fieldIsValidForType("DOI", item.itemType)) {
        const extra = typeof item.extra === "string" ? item.extra : "";
        item.extra = extra ? extra + "\nDOI: " + doi : "DOI: " + doi;
    }
    item.rights = xpathText(refXML, "program/license_ref[1]");
    item.url = xpathText(refXML, "doi_data/resource");
    let title = xpath(refXML, "titles[1]/title[1]")[0];
    if (!title && metadataXML) title = xpath(metadataXML, "titles[1]/title[1]")[0];
    if (title) {
        let t = trimInternal(removeUnsupportedMarkup(innerXML(title)));
        const subtitleNode = xpath(refXML, "titles[1]/subtitle[1]")[0];
        const subtitle = subtitleNode
            ? trimInternal(removeUnsupportedMarkup(innerXML(subtitleNode)))
            : "";
        if (subtitle) t = t.replace(/:$/, "") + ": " + subtitle;
        item.title = t.replace(/\s+<(sub|sup)>/g, "<$1>");
    }
    if (!item.title) item.title = "[No title found]";

    // Encoding damage (UTF-8 read as Latin-1), as 10.1057/9780230391116.0016 has it.
    for (const [field, value] of Object.entries(item)) {
        if (typeof value !== "string") continue;
        if (/[\u007F-\u009F]/.test(value)) {
            try {
                item[field] = redecodeUtf8(value);
            } catch {
                // eslint-disable-next-line no-control-regex -- control characters are what is taken out
                item[field] = value.replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
            }
        }
    }
    return item;
}
