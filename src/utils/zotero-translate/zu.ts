/**
 * ZotFlow Evo: the parts of `Zotero.Utilities` (zotero/utilities,
 * utilities.js and date.js, AGPL-3.0) that the ported translators use. No
 * I/O here. See FORK.md, "Retrieving metadata for a dropped PDF".
 */

export { cleanDOI } from "connector/find-file";

/** A creator as translators make them. */
export interface TranslatorCreator {
    firstName?: string;
    lastName?: string;
    creatorType?: string;
    /** 1: one field (an organisation, a single name). */
    fieldMode?: number;
}

/** `trimEndMatching()` (utilities.js). */
function trimEndMatching(str: string, charRe: RegExp): string {
    let end = str.length;
    while (end > 0 && charRe.test(str[end - 1] ?? "")) end--;
    return str.slice(0, end);
}

/** `Zotero.Utilities.trimInternal()`: whitespace runs to one space, trimmed. */
export function trimInternal(s: string): string {
    return s.replace(/[\xA0\r\n\s]+/g, " ").trim();
}

/** `Zotero.Utilities.capitalizeName()`: JOHN → John, O'NEAL → O'Neal; mixed case stays. */
export function capitalizeName(string: string): string {
    return string
        .split(" ")
        .map((part) =>
            part.toUpperCase() === part || part.toLowerCase() === part
                ? part
                      .toLowerCase()
                      .replace(/(^|[^\p{L}])\p{L}/gu, (m) => m.toUpperCase())
                : part,
        )
        .join(" ");
}

/** `Zotero.Utilities.cleanAuthor()`: a name string as first and last name. */
export function cleanAuthor(
    author: string,
    type: string,
    useComma = false,
): TranslatorCreator {
    const allCaps = "A-ZЀ-Я";
    const allCapsRe = new RegExp("^[" + allCaps + "]+$");
    const initialRe = new RegExp("^-?[" + allCaps + "]$");

    author = trimEndMatching(
        author.replace(/^[\s\u00A0.,/[\]:]+/, ""),
        /[\s\u00A0.,/[\]:]/,
    ).replace(/[\s\u00A0]+/, " ");

    let lastName: string;
    let firstName: string | undefined;
    if (useComma) {
        author = author.replace(/\.([^ ])/, ". $1");
        const splitNames = author.split(/[,،] ?/);
        if (splitNames.length > 1) {
            lastName = splitNames[0] ?? "";
            firstName = splitNames[1];
        } else {
            lastName = author;
        }
    } else {
        // Don't parse "Firstname Lastname [Country]" as "[Country], Firstname Lastname".
        let spaceIndex = author.length;
        do {
            spaceIndex = author.lastIndexOf(" ", spaceIndex - 1);
            lastName = author.substring(spaceIndex + 1);
            firstName = author.substring(0, spaceIndex);
        } while (!/\p{L}/u.test(lastName[0] ?? "") && spaceIndex > 0);
    }

    if (
        firstName &&
        allCapsRe.test(firstName) &&
        firstName.length < 4 &&
        (firstName.length === 1 || lastName.toUpperCase() !== lastName)
    ) {
        // The first name is probably initials.
        let newFirstName = "";
        for (const ch of firstName) newFirstName += " " + ch + ".";
        firstName = newFirstName.slice(1);
    }

    // Periods after all the initials.
    if (firstName) {
        let names = trimEndMatching(firstName.replace(/^[\s.]+/, ""), /[\s,]/);
        // Spaces around the first dash out.
        const dashIndex = names.search(/[-­‐-―−⸺⸻]/);
        if (dashIndex !== -1) {
            names =
                trimEndMatching(names.slice(0, dashIndex), /\s/) +
                "-" +
                names.slice(dashIndex + 1).replace(/^\s+/, "");
        }
        let newFirstName = "";
        for (const name of names.split(/(?:[\s.]+|(?=-))/)) {
            newFirstName += name;
            if (initialRe.test(name)) newFirstName += ".";
            newFirstName += " ";
        }
        firstName = newFirstName.replace(/ -/g, "-").trim();
    }

    return { firstName, lastName, creatorType: type };
}

/**
 * `Zotero.Date.strToISO()` for the dates the ported translators pass it:
 * ISO 8601 timestamps and dates ("2002-11-11T16:11:49Z" → "2002-11-11").
 * Zotero's free-text date parser is not ported: anything else gives false.
 */
export function strToISO(str: string): string | false {
    const m = /^\s*(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/.exec(str);
    if (!m) return false;
    let out = m[1] ?? "";
    if (m[2]) {
        out += "-" + m[2].padStart(2, "0");
        if (m[3]) out += "-" + m[3].padStart(2, "0");
    }
    return out;
}

/** `Zotero.Utilities.generateObjectKey()`: eight characters of Zotero's key alphabet. */
export function generateObjectKey(): string {
    const chars = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}
