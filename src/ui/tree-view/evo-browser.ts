/**
 * ZotFlow Evo (fork): what "open an item" opens — its PDF, else EPUB, else
 * web snapshot — used by a double click in the library browser and the
 * sidebar tree, and by links to source notes. (Until beta.41 this module
 * also made the old library tree work as a tab: selection, drags of
 * source-note links. The sidebar tree was rebuilt in beta.42.) See
 * FORK.md.
 */
import { workerBridge } from "bridge";
import { services } from "services/services";
import { AttachmentSelectModal } from "ui/modals/attachment-suggest";
import { openAttachment } from "utils/viewer";
import { openImage } from "ui/evo-image/open-image";
import {
    attachmentKind,
    choosePrimaryAttachment,
} from "utils/evo-library-model";

import type { App } from "obsidian";
import type { IDBZoteroItem } from "types/db-schema";
import type { AttachmentData } from "types/zotero-item";

/**
 * Open what an item stands for: its PDF, EPUB or web snapshot. A PDF comes
 * before an EPUB before a snapshot, and a link (to Google Books, say) never
 * counts; only when there are several of the best kind is the user asked
 * which (`choosePrimaryAttachment()`). Resolves to whether there was
 * something to open; `quiet` leaves out the notice when there was not.
 */
export async function openItemPrimaryAttachment(
    libraryID: number,
    key: string,
    app: App,
    { quiet = false }: { quiet?: boolean } = {},
): Promise<boolean> {
    const kindOf = (a: IDBZoteroItem<AttachmentData>) =>
        attachmentKind({
            contentType: a.raw?.data?.contentType,
            linkMode: a.raw?.data?.linkMode,
        });
    const attachments = (await workerBridge.dbHelper.getAttachments(
        libraryID,
        key,
    )) as IDBZoteroItem<AttachmentData>[];
    const { primary, choices } = choosePrimaryAttachment(attachments, kindOf);

    if (primary) {
        await openAttachment(primary.libraryID, primary.key, app);
        return true;
    }

    const item = await workerBridge.dbHelper.getItem(libraryID, key);
    if (!choices.length) {
        // The item may itself be the file (a PDF without a parent item).
        // ZotFlow Evo: an image opens in the image tab.
        if (item?.itemType === "attachment" && kindOf(item) === "image") {
            await openImage(app, libraryID, key);
            return true;
        }
        if (
            item?.itemType === "attachment" &&
            kindOf(item) !== "link" &&
            kindOf(item) !== "other"
        ) {
            await openAttachment(libraryID, key, app);
            return true;
        }
        if (!quiet) {
            services.notificationService.notify(
                "warning",
                "This item has no PDF, EPUB or web snapshot.",
            );
        }
        return false;
    }
    if (!item) {
        if (!quiet) {
            services.notificationService.notify(
                "warning",
                "Item not found in the local database.",
            );
        }
        return false;
    }
    new AttachmentSelectModal(app, item, choices).open();
    return true;
}
