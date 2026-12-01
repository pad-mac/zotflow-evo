/**
 * ZotFlow Evo: from a translator's item to the items Zotero's web API
 * takes. Ports, AGPL-3.0:
 * - the translation framework's finishing of an item from a search
 *   translator (`Zotero.Translate.Sandbox.Search._itemDone` and
 *   `Sandbox.Web._itemDone`, zotero/translate src/translation/translate.js);
 * - `Zotero.Utilities.Item.itemToAPIJSON()` (zotero/utilities,
 *   utilities_item.js), with the field tables of Zotero's schema
 *   (`types/zotero-csl-schema`, `types/zotero-base-fields`).
 * - what Zotero's `Zotero.Item.setField()` does to a value as the item is
 *   saved (zotero/zotero chrome/content/zotero/xpcom/data/item.js): trimmed,
 *   NFC-normalized, line breaks out of one-line fields, empty values left out;
 *   creator names trimmed. Not ported: its hyphenation of ISBNs.
 * No I/O here. See FORK.md, "Retrieving metadata for a dropped PDF".
 */
import { BASE_FIELD_MAP } from "types/zotero-base-fields";
import { ITEM_TYPE_CREATORS, ITEM_TYPE_FIELDS } from "types/zotero-csl-schema";
import { generateObjectKey } from "utils/zotero-translate/zu";

import type { TranslatorCreator } from "utils/zotero-translate/zu";

/** An item as translators build it (`new Zotero.Item(type)`), base field names allowed. */
export interface TranslatorItem {
    itemType: string;
    creators: TranslatorCreator[];
    tags: (string | { tag?: string; name?: string })[];
    notes: (string | { note?: string })[];
    attachments: unknown[];
    [field: string]: unknown;
}

/** An item in the web API's JSON. */
export type ApiJsonItem = Record<string, unknown> & { itemType: string };

/** `new Zotero.Item(type)` in a translator's sandbox. */
export function newTranslatorItem(itemType: string): TranslatorItem {
    return { itemType, creators: [], tags: [], notes: [], attachments: [] };
}

/** Every field name Zotero knows (`Zotero.ItemFields.getID()`), base fields included. */
const KNOWN_FIELDS: ReadonlySet<string> = new Set([
    ...Object.values(ITEM_TYPE_FIELDS).flat(),
    ...Object.values(BASE_FIELD_MAP).flatMap((m) => Object.keys(m)),
]);

/** Every creator type Zotero knows (`Zotero.CreatorTypes.getID()`). */
const KNOWN_CREATOR_TYPES: ReadonlySet<string> = new Set(
    Object.values(ITEM_TYPE_CREATORS).flat(),
);

/** `Zotero.ItemTypes.getID()`: a type Zotero has (attachments, notes and annotations aside). */
export function isItemType(itemType: string): boolean {
    return (
        itemType in ITEM_TYPE_FIELDS &&
        !["attachment", "note", "annotation"].includes(itemType)
    );
}

/** `Zotero.ItemFields.isValidForType()`, a base field counting through its mapping. */
export function fieldIsValidForType(field: string, itemType: string): boolean {
    const fields = ITEM_TYPE_FIELDS[itemType] ?? [];
    return fields.includes(BASE_FIELD_MAP[itemType]?.[field] ?? field);
}

/** Fields that keep their line breaks (`Zotero.ItemFields.isMultiline()`). */
const MULTILINE_FIELDS: ReadonlySet<string> = new Set(["abstractNote", "extra"]);

/** A value as `Zotero.Item.setField()` stores it; "" when it would be left out. */
export function fieldValue(field: string, value: string): string {
    let v = value.trim().normalize();
    if (!MULTILINE_FIELDS.has(field)) v = v.replace(/[\r\n]+/g, " ");
    return v;
}

/** `Zotero.Date.dateToISO()`: "2026-12-01T12:00:00Z". */
function dateToISO(date: Date): string {
    return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * What the framework does to an item a search translator completes, before
 * it is saved: the library catalog, the access date, a type's own title
 * field. Throws when there is no title, as the framework fails then.
 */
export function finishSearchItem(
    item: TranslatorItem,
    translatorLabel: string,
    now: Date = new Date(),
): TranslatorItem {
    const out: TranslatorItem = { ...item };
    if (!out.itemType) out.itemType = "webpage";
    // Search: always set, even under a parent translator.
    if (out.libraryCatalog === undefined) out.libraryCatalog = translatorLabel;
    if (out.libraryCatalog && !fieldIsValidForType("libraryCatalog", out.itemType))
        delete out.libraryCatalog;
    if (out.url && out.accessDate === undefined) out.accessDate = dateToISO(now);
    const altTitle = BASE_FIELD_MAP[out.itemType]?.title;
    if (altTitle && out[altTitle]) out.title = out[altTitle];
    if (!out.title) throw new Error("No title specified for item");
    if (out.version) {
        // "item.version is deprecated; set item.versionNumber instead".
        out.versionNumber = out.version;
        delete out.version;
    }
    return out;
}

/**
 * `Zotero.Utilities.Item.itemToAPIJSON()`: the item, then its notes as
 * child notes. Unknown and invalid fields are dropped, base fields mapped to
 * the type's own, tags made automatic (type 1).
 */
export function itemToAPIJSON(
    item: TranslatorItem,
    now: Date = new Date(),
): ApiJsonItem[] {
    const newItem: ApiJsonItem = {
        key: generateObjectKey(),
        version: 0,
        itemType: item.itemType,
    };
    const newItems: ApiJsonItem[] = [newItem];

    let itemType = item.itemType;
    if (!isItemType(itemType)) {
        itemType = "webpage";
        newItem.itemType = itemType;
    }

    for (const [field, value] of Object.entries(item)) {
        if (
            field === "complete" ||
            field === "itemID" ||
            field === "attachments" ||
            field === "seeAlso" ||
            field === "itemType"
        )
            continue;

        if (field === "creators") {
            const creators: Record<string, string>[] = [];
            for (const creator of (value as TranslatorCreator[]) ?? []) {
                const firstName = (creator.firstName ?? "").trim();
                const lastName = (creator.lastName ?? "").trim();
                if (!firstName && !lastName) continue;
                const newCreator: Record<string, string> =
                    !firstName || creator.fieldMode === 1
                        ? { name: lastName }
                        : { firstName, lastName };
                newCreator.creatorType =
                    creator.creatorType && KNOWN_CREATOR_TYPES.has(creator.creatorType)
                        ? creator.creatorType
                        : "author";
                creators.push(newCreator);
            }
            newItem.creators = creators;
        } else if (field === "tags") {
            const tags: { tag: string; type: number }[] = [];
            for (let tag of (value as TranslatorItem["tags"]) ?? []) {
                if (typeof tag === "object") {
                    if (tag.tag) tag = tag.tag;
                    else if (tag.name) tag = tag.name;
                    else continue;
                } else if (tag === "") {
                    continue;
                }
                tags.push({ tag: String(tag), type: 1 });
            }
            newItem.tags = tags;
        } else if (field === "notes") {
            for (let note of (value as TranslatorItem["notes"]) ?? []) {
                if (typeof note === "object") {
                    if (!note.note) continue;
                    note = note.note;
                }
                newItems.push({
                    itemType: "note",
                    parentItem: newItem.key,
                    note: String(note),
                });
            }
        } else if (KNOWN_FIELDS.has(field)) {
            let val: string;
            if (typeof value === "string") val = value;
            else if (typeof value === "number" || typeof value === "boolean") val = String(value);
            // `val.toString()` in Zotero: an array joined by commas; another
            // object would be "[object Object]", which is left out here.
            else if (Array.isArray(value)) val = value.join(",");
            else continue;

            // From a base field, if the type maps it (and does not have it yet).
            const mapped = BASE_FIELD_MAP[itemType]?.[field];
            val = fieldValue(mapped ?? field, val);
            if (!val) continue;
            if (mapped) {
                if (mapped !== field && !newItem[mapped]) newItem[mapped] = val;
                continue;
            }
            if ((ITEM_TYPE_FIELDS[itemType] ?? []).includes(field)) {
                if (field === "accessDate" && val === "CURRENT_TIMESTAMP")
                    val = dateToISO(now);
                newItem[field] = val;
            }
        }
    }
    return newItems;
}
