/**
 * ZotFlow Evo: `utils/evo-zotero-links.ts` — what a Zotero file dropped
 * into a note becomes, and reading a Zotero image's address back.
 */
import { describe, expect, it } from "vitest";

import {
    attachmentLink,
    dropLinkOf,
    openAttachmentUri,
    parseZoteroItemUri,
    zoteroImageEmbed,
} from "utils/evo-zotero-links";
import { listOrderFor, rememberListOrder } from "ui/evo-image/list-order";

describe("links of standalone files", () => {
    it("a PDF, EPUB or snapshot: a link through the plugin's URI that opens it", () => {
        expect(openAttachmentUri(123, "ABCD1234")).toBe(
            "obsidian://zotflow?type=open-attachment&libraryID=123&key=ABCD1234",
        );
        for (const kind of ["pdf", "epub", "snapshot"]) {
            expect(
                dropLinkOf({ libraryID: 123, key: "ABCD1234", title: "Paper", attachment: kind }, false),
            ).toBe("[Paper](obsidian://zotflow?type=open-attachment&libraryID=123&key=ABCD1234)");
        }
    });

    it("an image: an embed of its Zotero address, personal or group", () => {
        expect(dropLinkOf({ libraryID: 123, key: "IMG00001", title: "Fig 1", attachment: "image" }, false)).toBe(
            "![Fig 1](zotero://select/library/items/IMG00001)",
        );
        expect(zoteroImageEmbed("Fig 1", true, 77, "IMG00001")).toBe(
            "![Fig 1](zotero://select/groups/77/items/IMG00001)",
        );
    });

    it("anything else (a link, another file, no kind) drops as before: nothing of its own", () => {
        for (const attachment of ["link", "other", "linked", null, undefined]) {
            expect(dropLinkOf({ libraryID: 1, key: "K", title: "t", attachment }, false)).toBeNull();
        }
    });

    it("the text has no brackets, bars or line breaks, and is never empty", () => {
        expect(attachmentLink("A [draft] | v2\nfinal", 1, "K")).toBe(
            "[A draft v2 final](obsidian://zotflow?type=open-attachment&libraryID=1&key=K)",
        );
        expect(attachmentLink("[]", 1, "K")).toMatch(/^\[Attachment\]/);
        expect(zoteroImageEmbed("  ", false, 1, "IMG00001")).toMatch(/^!\[Image\]/);
    });
});

describe("parseZoteroItemUri", () => {
    it("reads back what the embeds write", () => {
        expect(parseZoteroItemUri("zotero://select/library/items/IMG00001")).toEqual({ group: null, key: "IMG00001" });
        expect(parseZoteroItemUri("zotero://select/groups/77/items/IMG00001")).toEqual({ group: 77, key: "IMG00001" });
    });

    it("anything else is no item address", () => {
        for (const uri of [
            "zotero://select/library/collections/ABCD1234",
            "zotero://open-pdf/library/items/IMG00001",
            "zotero://select/library/items/short",
            "zotero://select/library/items/IMG00001/extra",
            "https://example.org/img.png",
        ]) {
            expect(parseZoteroItemUri(uri)).toBeNull();
        }
    });
});

describe("the list order the image tab steps through", () => {
    it("the last list used, when it holds the item; else the item alone", () => {
        rememberListOrder(1, ["B", "A", "C"]);
        expect(listOrderFor(1, "A")).toEqual(["B", "A", "C"]);
        expect(listOrderFor(1, "Z")).toEqual(["Z"]);
        expect(listOrderFor(2, "A")).toEqual(["A"]);
    });
});
