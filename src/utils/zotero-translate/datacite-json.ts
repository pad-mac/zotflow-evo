/**
 * ZotFlow Evo: port of Zotero's "Datacite JSON" import translator
 * (zotero/translators, translatorID b5b5808b-1c61-473d-9a02-e1f5ba7b8eef,
 * AGPL-3.0): a DataCite record from doi.org as a translator item, line by
 * line. No I/O here.
 */
import { newTranslatorItem } from "utils/zotero-translate/item-json";
import { cleanAuthor } from "utils/zotero-translate/zu";

import type { TranslatorItem } from "utils/zotero-translate/item-json";

const mappingTypes: Record<string, string> = {
    article: "preprint",
    book: "book",
    chapter: "bookSection",
    "article-journal": "journalArticle",
    "article-magazine": "magazineArticle",
    "article-newspaper": "newspaperArticle",
    thesis: "thesis",
    "entry-encyclopedia": "encyclopediaArticle",
    "entry-dictionary": "dictionaryEntry",
    "paper-conference": "conferencePaper",
    personal_communication: "letter",
    manuscript: "manuscript",
    interview: "interview",
    motion_picture: "film",
    graphic: "artwork",
    webpage: "webpage",
    report: "report",
    bill: "bill",
    legal_case: "case",
    patent: "patent",
    legislation: "statute",
    map: "map",
    "post-weblog": "blogPost",
    post: "forumPost",
    song: "audioRecording",
    speech: "presentation",
    broadcast: "radioBroadcast",
    dataset: "dataset",
};

/** A person or organisation in DataCite's JSON. */
interface DcName {
    name?: string;
    nameType?: string;
    familyName?: string;
    givenName?: string;
    contributorType?: string;
}
type Str = string | number;
/** The parts of DataCite's JSON the translator reads. */
interface DcRecord {
    types?: { citeproc?: string; schemaOrg?: string; resourceTypeGeneral?: string };
    titles?: { title?: string; titleType?: string }[];
    creators?: DcName[];
    contributors?: DcName[];
    publisher?: string | { name?: string };
    dates?: { date?: string; dateType?: string }[];
    publicationYear?: Str;
    doi?: string;
    url?: string;
    language?: string;
    subjects?: { subject?: string }[];
    formats?: string[];
    sizes?: string[];
    version?: string;
    rightsList?: { rights?: string }[];
    descriptions?: { description?: string; descriptionType?: string }[];
    container?: {
        type?: string;
        title?: string;
        volume?: Str;
        firstPage?: Str;
        lastPage?: Str;
        identifier?: string;
        identifierType?: string;
    };
    relatedItems?: {
        relationType?: string;
        volume?: Str;
        titles?: { title?: string }[] | { title?: string };
        relatedItemIdentifier?: {
            relatedItemIdentifier?: string;
            relatedItemIdentifierType?: string;
        };
        issue?: Str;
        publicationYear?: Str;
        firstPage?: Str;
        lastPage?: Str;
        edition?: Str;
        contributor?: DcName[];
    }[];
    relatedIdentifiers?: { relatedIdentifier?: string; relatedIdentifierType?: string }[];
}

function person(
    c: DcName,
    role: string,
    useComma: boolean,
): TranslatorItem["creators"][number] {
    if (c.familyName && c.givenName)
        return { lastName: c.familyName, firstName: c.givenName, creatorType: role };
    if (c.nameType === "Personal") return cleanAuthor(String(c.name ?? ""), role, useComma);
    return { lastName: c.name, creatorType: role, fieldMode: 1 };
}

/** `detectImport()`: whether a doi.org answer is DataCite's JSON. */
export function isDataciteJson(text: string): boolean {
    return (
        text.includes("http://datacite.org/schema") ||
        text.includes('"agency": "DataCite"') ||
        text.includes('"providerId": ')
    );
}

/** `doImport()`. */
export function importDataciteJson(text: string): TranslatorItem {
    const data = JSON.parse(text) as DcRecord;
    const types = data.types ?? {};

    let type = "journalArticle";
    // The citeproc mapping, for records before DataCite Kernel 4.
    if (types.citeproc && mappingTypes[types.citeproc]) type = mappingTypes[types.citeproc] ?? type;
    if (
        types.schemaOrg &&
        [
            "softwaresourcecode",
            "softwareapplication",
            "mobileapplication",
            "videogame",
            "webapplication",
        ].includes(types.schemaOrg.toLowerCase())
    )
        type = "computerProgram";
    // DataCite maps some book chapters to citeproc's "article".
    if (types.resourceTypeGeneral === "BookChapter") type = "bookSection";

    const item = newTranslatorItem(type);
    let title = "";
    let alternateTitle = "";
    for (const titleElement of data.titles ?? []) {
        if (!titleElement.title) continue;
        if (!titleElement.titleType) title = titleElement.title + title;
        else if (String(titleElement.titleType).toLowerCase() === "subtitle")
            title = title + ": " + titleElement.title;
        else if (!alternateTitle) alternateTitle = titleElement.title;
    }
    item.title = title || alternateTitle;

    for (const creator of data.creators ?? []) item.creators.push(person(creator, "author", true));
    for (const contributor of data.contributors ?? []) {
        let role = "contributor";
        switch (String(contributor.contributorType ?? "").toLowerCase()) {
            case "editor":
                role = "editor";
                break;
            case "producer":
                role = "producer";
                break;
        }
        item.creators.push(person(contributor, role, false));
    }
    item.publisher = typeof data.publisher === "object" ? data.publisher.name : data.publisher;
    if (data.dates) {
        const dates: Record<string, string | undefined> = {};
        for (const date of data.dates) dates[date.dateType ?? ""] = date.date;
        item.date =
            dates.Issued ||
            dates.Updated ||
            dates.Available ||
            dates.Accepted ||
            dates.Submitted ||
            dates.Created ||
            data.publicationYear;
    }

    item.DOI = data.doi;
    item.url = data.url;
    item.language = data.language;
    for (const subject of data.subjects ?? []) item.tags.push(subject.subject ?? "");
    if (data.formats) item.medium = data.formats.join();
    if (data.sizes) item.pages = item.artworkSize = data.sizes.join(", ");
    item.version = data.version;
    if (data.rightsList) item.rights = data.rightsList.map((x) => x.rights).join(", ");

    let descriptionNote = "";
    for (const description of data.descriptions ?? []) {
        if (description.descriptionType === "Abstract") item.abstractNote = description.description;
        else
            descriptionNote +=
                "<h2>" + String(description.descriptionType) + "</h2>\n" + String(description.description);
    }
    if (descriptionNote !== "") item.notes.push({ note: descriptionNote });

    const container = data.container;
    if (container) {
        if (container.type === "Series") {
            item.publicationTitle = container.title;
            item.volume = container.volume;
            const pages = String(container.firstPage || "") + String(container.lastPage || "");
            if (!item.pages && pages !== "") item.pages = pages;
        }
        if (container.identifier && container.identifierType) {
            if (container.identifierType === "ISSN") item.ISSN = container.identifier;
            if (container.identifierType === "ISBN") item.ISBN = container.identifier;
        }
    }
    for (const related of data.relatedItems ?? []) {
        // Containers as Metadata Kernel 4.4 has them; only IsPublishedIn.
        if (related.relationType !== "IsPublishedIn") continue;
        item.volume = related.volume;
        const titles = related.titles;
        if (titles) {
            // An empty array gives `titles.title`, undefined, as in the translator.
            item.publicationTitle = Array.isArray(titles) ? titles[0]?.title : titles.title;
        }
        const id = related.relatedItemIdentifier;
        if (id) {
            if (id.relatedItemIdentifierType === "ISSN") item.ISSN = id.relatedItemIdentifier;
            else if (id.relatedItemIdentifierType === "ISBN") item.ISBN = id.relatedItemIdentifier;
        }
        item.issue = related.issue;
        if (related.publicationYear) item.date = related.publicationYear;
        item.pages =
            related.firstPage && related.lastPage
                ? String(related.firstPage) + "-" + String(related.lastPage)
                : String(related.firstPage || "") + String(related.lastPage || "");
        item.edition = related.edition;
        if (Array.isArray(related.contributor)) {
            for (const contributor of related.contributor) {
                const role = contributor.contributorType === "Editor" ? "editor" : "contributor";
                item.creators.push(person(contributor, role, true));
            }
        }
        break;
    }
    for (const relates of data.relatedIdentifiers ?? []) {
        if (!item.ISSN && relates.relatedIdentifierType === "ISSN") item.ISSN = relates.relatedIdentifier;
        if (!item.ISBN && relates.relatedIdentifierType === "ISBN") item.ISBN = relates.relatedIdentifier;
    }
    // Duplicate creators out (several roles in DataCite's record).
    const unique = new Set(item.creators.map((c) => JSON.stringify(c)));
    item.creators = Array.from(unique).map((s) => JSON.parse(s) as TranslatorItem["creators"][number]);
    return item;
}
