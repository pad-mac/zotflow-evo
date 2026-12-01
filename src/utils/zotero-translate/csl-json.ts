/**
 * ZotFlow Evo: port of `Zotero.Utilities.Item.itemFromCSLJSON()`
 * (zotero/utilities, utilities_item.js, AGPL-3.0), which Zotero's "CSL
 * JSON" import translator runs on each record, with the CSL mappings of
 * Zotero's schema (`types/zotero-csl-schema`). Not ported: the check that
 * an EDTF range parses back (`Zotero.Date.parseEDTF`) and the quoting of a
 * literal date that would not export as the same literal; dates are spelled
 * with Zotero's English month names. No I/O here.
 */
import { BASE_FIELD_MAP } from "types/zotero-base-fields";
import {
    CSL_DATE_FIELDS,
    CSL_NAME_TYPES,
    CSL_TEXT_FIELDS,
    CSL_TYPES,
    ITEM_TYPE_CREATORS,
    ITEM_TYPE_FIELDS,
} from "types/zotero-csl-schema";
import { newTranslatorItem } from "utils/zotero-translate/item-json";

import type { TranslatorItem } from "utils/zotero-translate/item-json";

type CslDate = {
    "date-parts"?: unknown[][];
    literal?: string;
    raw?: string;
    season?: string | number;
    circa?: unknown;
    year?: unknown;
    month?: unknown;
    day?: unknown;
};
type CslName = { family?: string; given?: string; literal?: string };
export type CslItem = Record<string, unknown> & { type?: string };

const MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

function validFor(field: string, itemType: string): string | null {
    const mapped = BASE_FIELD_MAP[itemType]?.[field] ?? field;
    return (ITEM_TYPE_FIELDS[itemType] ?? []).includes(mapped) ? mapped : null;
}

function toInt(val: unknown): number | false {
    if (typeof val === "string" && /^-?[0-9]+$/.test(val)) val = parseInt(val, 10);
    return Number.isInteger(val) ? (val as number) : false;
}

/** `cslDateToEDTF()`: a range or circa date as EDTF, else false. */
function cslDateToEDTF(cslDate: CslDate): string | false {
    if (cslDate.season) return false;
    const dateParts = cslDate["date-parts"];
    if (!dateParts || !dateParts[0] || !dateParts[0].length) return false;
    const hasEnd = !!(dateParts[1] && dateParts[1].length);
    if (!hasEnd && !cslDate.circa) return false;
    const toEDTF = (parts: unknown[]): string | false => {
        const year = toInt(parts[0]);
        if (year === false || year < -9999 || year > 9999) return false;
        let edtf = (year < 0 ? "-" : "") + String(Math.abs(year)).padStart(4, "0");
        if (parts.length > 1) {
            const month = toInt(parts[1]);
            if (month === false || month < 1 || month > 12) return false;
            edtf += "-" + String(month).padStart(2, "0");
            if (parts.length > 2) {
                const day = toInt(parts[2]);
                if (day === false || day < 1 || day > 31) return false;
                edtf += "-" + String(day).padStart(2, "0");
            }
        }
        return edtf;
    };
    let date = toEDTF(dateParts[0]);
    if (date === false) return false;
    if (hasEnd) {
        const end = toEDTF(dateParts[1] ?? []);
        if (end === false || end < date) return false;
        date += "/" + end;
    }
    if (cslDate.circa) date += "~";
    return date;
}

/** `Zotero.Date.formatDate()` (long form, English). `month` counts from 0. */
/** A date part as text (CSL-JSON gives numbers or strings). */
function part(v: unknown): string {
    return typeof v === "number" || typeof v === "string" ? String(v) : "";
}

function formatDate(date: { year?: unknown; month?: number; day?: unknown }): string {
    let string = "";
    if (date.month !== undefined && MONTHS[date.month]) {
        string += MONTHS[date.month];
        string += date.day ? " " + part(date.day) + ", " : " ";
    }
    if (date.year) string += part(date.year);
    return string;
}

/** `itemFromCSLJSON(item, cslItem)` on a new item. */
export function itemFromCSLJSON(input: CslItem): TranslatorItem {
    const cslItem: CslItem = { ...input };
    if (!cslItem.type) throw new Error("No 'type' provided in CSL-JSON");
    const type = cslItem.type;

    // Special cases, so that no data is lost to a narrower type.
    let zoteroType: string;
    if (type === "bill" && (cslItem.publisher || cslItem["number-of-volumes"])) {
        zoteroType = "hearing";
    } else if (
        type === "broadcast" &&
        (cslItem.archive ||
            cslItem.archive_location ||
            cslItem["container-title"] ||
            cslItem["event-place"] ||
            cslItem.publisher ||
            cslItem["publisher-place"] ||
            cslItem.source)
    ) {
        zoteroType = cslItem.author && cslItem.director ? "radioBroadcast" : "tvBroadcast";
    } else if (type === "book" && cslItem.version) {
        zoteroType = "computerProgram";
    } else if (type === "song" && cslItem.number) {
        zoteroType = "podcast";
    } else if (
        type === "motion_picture" &&
        (cslItem["collection-title"] ||
            cslItem.volume ||
            cslItem["number-of-volumes"] ||
            cslItem.ISBN)
    ) {
        zoteroType = "videoRecording";
    } else {
        zoteroType = CSL_TYPES[type] ?? "document";
    }
    const item = newTranslatorItem(zoteroType);

    if (
        ["audioRecording", "presentation", "videoRecording"].includes(zoteroType) &&
        cslItem["event-place"] !== undefined
    ) {
        cslItem["publisher-place"] = cslItem["event-place"];
        delete cslItem["event-place"];
    }

    // Text fields: the first of a variable's fields the type takes.
    for (const [variable, fields] of Object.entries(CSL_TEXT_FIELDS)) {
        if (!(variable in cslItem)) continue;
        for (const field of fields) {
            const target = validFor(field, zoteroType);
            if (target) {
                item[target] = cslItem[variable];
                break;
            }
        }
    }

    // Names: a creator type the item type does not take becomes its primary one.
    const creatorsDone = new Set<string>();
    for (const [cslVar, creatorType] of Object.entries(CSL_NAME_TYPES)) {
        if (creatorsDone.has(cslVar)) continue;
        creatorsDone.add(cslVar);
        const names = cslItem[cslVar];
        if (!Array.isArray(names)) continue;
        const allowed = ITEM_TYPE_CREATORS[zoteroType] ?? [];
        const finalType = allowed.includes(creatorType) ? creatorType : (allowed[0] ?? "author");
        for (const name of names as CslName[]) {
            const creator: TranslatorItem["creators"][number] = {};
            if (name.family || name.given) {
                creator.lastName = name.family || "";
                creator.firstName = name.given || "";
            } else if (name.literal) {
                creator.lastName = name.literal;
                creator.fieldMode = 1;
            } else {
                continue;
            }
            creator.creatorType = finalType;
            item.creators.push(creator);
        }
    }

    // Dates.
    for (const [variable, field] of Object.entries(CSL_DATE_FIELDS)) {
        if (!(variable in cslItem)) continue;
        const target = validFor(field, zoteroType);
        if (!target) continue;
        const cslDate = (cslItem[variable] ?? {}) as CslDate;
        let date = "";
        const edtf = variable !== "accessed" && !cslDate.literal && !cslDate.raw && cslDateToEDTF(cslDate);
        if (cslDate.literal || cslDate.raw) {
            date = String(cslDate.literal || cslDate.raw);
        } else if (edtf) {
            date = edtf;
        } else {
            const parts = cslDate["date-parts"]?.[0];
            const newDate: { year?: unknown; month?: unknown; day?: unknown } = {
                year: cslDate.year,
                month: cslDate.month,
                day: cslDate.day,
            };
            if (Array.isArray(parts)) {
                if (parts[0]) newDate.year = parts[0];
                if (parts[1]) newDate.month = parts[1];
                if (parts[2]) newDate.day = parts[2];
            }
            if (newDate.year) {
                if (variable === "accessed") {
                    date = part(newDate.year).padStart(4, "0");
                    if (newDate.month) {
                        date += "-" + part(newDate.month).padStart(2, "0");
                        if (newDate.day) date += "-" + part(newDate.day).padStart(2, "0");
                    }
                } else {
                    const month = newDate.month ? Number(newDate.month) - 1 : undefined;
                    date = formatDate({ year: newDate.year, month, day: newDate.day });
                    if (cslDate.season) date = String(cslDate.season) + " " + date;
                }
            }
        }
        item[target] = date;
    }
    return item;
}
