/**
 * ZotFlow Evo (fork): what a Zotero file dropped into a note becomes. Pure.
 *
 * - A standalone PDF, EPUB or snapshot (no parent item, so no source note):
 *   a link through the plugin's own URI, which opens it in the reader
 *   (`obsidian://zotflow?type=open-attachment…`).
 * - An image: an image embed of its Zotero address,
 *   `![title](zotero://select/library/items/KEY)`. The address names the
 *   attachment, not a path, so it is the same on every computer; ZotFlow
 *   shows the image from wherever the file is on this one (see
 *   ui/evo-image/zotero-image-links.ts). Without ZotFlow it is a link that
 *   selects the item in Zotero.
 */

import { zoteroLibraryPrefix, zoteroSelectItemUri } from "utils/zotero-uri";

/** A link's or an image's text: no brackets, bars or line breaks. */
function linkText(title: string): string {
    return title.replace(/[[\]|]/g, "").replace(/\s+/g, " ").trim();
}

/** `obsidian://zotflow?type=open-attachment&…`: opens the file in the reader. */
export function openAttachmentUri(libraryID: number, key: string): string {
    return `obsidian://zotflow?type=open-attachment&libraryID=${libraryID}&key=${encodeURIComponent(key)}`;
}

/** A markdown link that opens an attachment. */
export function attachmentLink(
    title: string,
    libraryID: number,
    key: string,
): string {
    return `[${linkText(title) || "Attachment"}](${openAttachmentUri(libraryID, key)})`;
}

/** An image embed of a Zotero image attachment. */
export function zoteroImageEmbed(
    title: string,
    isGroup: boolean,
    libraryID: number,
    key: string,
): string {
    const uri = zoteroSelectItemUri(zoteroLibraryPrefix(isGroup, libraryID), key);
    return `![${linkText(title) || "Image"}](${uri})`;
}

/**
 * What a standalone attachment dropped into a note becomes: a PDF, EPUB or
 * snapshot a link that opens it, an image its embed; anything else nothing
 * (it drops as its title).
 */
export function dropLinkOf(
    item: {
        libraryID: number;
        key: string;
        title: string;
        attachment?: string | null;
    },
    isGroup: boolean,
): string | null {
    switch (item.attachment) {
        case "pdf":
        case "epub":
        case "snapshot":
            return attachmentLink(item.title, item.libraryID, item.key);
        case "image":
            return zoteroImageEmbed(item.title, isGroup, item.libraryID, item.key);
        default:
            return null;
    }
}

/** What a `zotero://select/…/items/KEY` address names. */
export interface ZoteroItemAddress {
    /** The group's ID, or null for the personal library. */
    group: number | null;
    key: string;
}

const ITEM_URI = /^zotero:\/\/select\/(?:library|groups\/(\d+))\/items\/([A-Z0-9]{8})$/;

/** The item a `zotero://select/…` address names, or null. */
export function parseZoteroItemUri(uri: string): ZoteroItemAddress | null {
    const m = ITEM_URI.exec(uri.trim());
    if (!m) return null;
    return { group: m[1] ? Number(m[1]) : null, key: m[2]! };
}
