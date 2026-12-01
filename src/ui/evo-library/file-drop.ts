/**
 * ZotFlow Evo: files dropped on a collection (its row in the collection
 * list, or the items list showing it) become items there, as in Zotero:
 * each file is added, and a PDF gets Zotero's "Retrieve Metadata for PDF"
 * (utils/zotero-translate/recognize): a parent item from its metadata, in
 * that collection, with the PDF under it, named by the "file name" template
 * and titled "PDF". With no match the file stays on its own, titled by its
 * name. Shift held at the drop skips the retrieval. See FORK.md, "Retrieving
 * metadata for a dropped PDF".
 *
 * Unlike Zotero (which imports the file first and makes it a child after),
 * the metadata is retrieved before anything is created, so the file is
 * uploaded once, under its final name.
 */
import { requestUrl } from "obsidian";
import { useState } from "react";

import { workerBridge } from "bridge";
import { WebApiConnector } from "connector/web-api";
import { namePartsOf } from "connector/protocol";
import { sniffFileType } from "connector/find-file";
import { services } from "services/services";
import { EVO_ITEMS_MIME } from "ui/evo-library/actions";
import { attachRefusal, lookupIsbn } from "ui/evo-library/attach-file";
import { sharedFolderOf } from "ui/evo-library/shared-folder";
import { recognizePdf } from "utils/zotero-translate/recognize";
import { browserXmlParser } from "utils/zotero-translate/xml";
import { newTranslatorItem } from "utils/zotero-translate/item-json";

import type { DragEvent as ReactDragEvent } from "react";
import type { App, TFile } from "obsidian";
import type { ApiItem } from "connector/protocol";
import type { RecognizerData } from "utils/zotero-translate/recognize";
import type { Http } from "utils/zotero-translate/search";
import type { TranslatorItem } from "utils/zotero-translate/item-json";

/** Where dropped files go. */
export interface FileDropTarget {
    libraryID: number;
    /** null: the library itself. */
    collectionKey: string | null;
}

/** A dropped file, its bytes read later. */
interface DroppedFile {
    name: string;
    type: string;
    read: () => Promise<ArrayBuffer>;
}

/** Obsidian's drag state for files dragged out of its file explorer (not in its API). */
interface ObsidianDraggable {
    type?: string;
    file?: TFile;
    files?: TFile[];
}

function vaultDraggable(app: App): ObsidianDraggable | null {
    const manager = (app as unknown as { dragManager?: { draggable?: ObsidianDraggable | null } })
        .dragManager;
    return manager?.draggable ?? null;
}

function vaultFiles(app: App): TFile[] {
    const d = vaultDraggable(app);
    if (!d) return [];
    const list = d.type === "file" && d.file ? [d.file] : d.type === "files" ? (d.files ?? []) : [];
    return list.filter((f) => typeof (f as { extension?: unknown }).extension === "string");
}

/** Whether a drag carries files: from the system, or from Obsidian's file explorer. */
export function dragHasFiles(dataTransfer: DataTransfer): boolean {
    const types = Array.from(dataTransfer.types);
    // Items dragged out of a table are no files.
    if (types.includes(EVO_ITEMS_MIME)) return false;
    if (types.includes("Files")) return true;
    return vaultFiles(services.app).length > 0;
}

/** The files of a drop; read at the drop (the browser empties the list after it). */
export function droppedFiles(dataTransfer: DataTransfer): DroppedFile[] {
    const system = Array.from(dataTransfer.files ?? []);
    if (system.length)
        return system.map((f) => ({ name: f.name, type: f.type, read: () => f.arrayBuffer() }));
    const app = services.app;
    return vaultFiles(app).map((f) => ({
        name: f.name,
        type: "",
        read: () => app.vault.readBinary(f),
    }));
}

/** Requests of the ported translators, through Obsidian (no CORS, redirects followed). */
const http: Http = async (url, init) => {
    const res = await requestUrl({
        url,
        method: init?.method ?? "GET",
        headers: init?.headers,
        body: init?.body,
        throw: false,
    });
    let text = "";
    try {
        text = res.text;
    } catch {
        // No body.
    }
    return { status: res.status, text };
};

/** ZotFlow's ISBN lookup as a translator item (the ISBN step of the recognizer). */
async function isbnItem(isbn: string): Promise<TranslatorItem | null> {
    const book = await lookupIsbn(isbn.replace(/[^\dX]/gi, ""));
    if (!book) return null;
    const item = newTranslatorItem("book");
    Object.assign(item, {
        title: book.title,
        date: book.date,
        publisher: book.publisher,
        place: book.place,
        numPages: book.numPages,
        language: book.language,
        ISBN: book.ISBN,
    });
    item.creators = book.creators.map((c) => ({ ...c }));
    return item.title ? item : null;
}

let connector: WebApiConnector | null = null;
function api(): WebApiConnector {
    connector ??= new WebApiConnector();
    return connector;
}

/** One file after another, across drops (Zotero's recognizer queue does the same). */
let queue: Promise<void> = Promise.resolve();

function baseName(name: string): { base: string; extension: string } {
    const m = /^(.*?)(?:\.([^.]+))?$/.exec(name);
    return { base: m?.[1] || name, extension: (m?.[2] ?? "").toLowerCase() };
}

/** Why files cannot be dropped in this library, or null. */
export function fileDropRefusal(libraryID: number): string | null {
    if (sharedFolderOf(libraryID))
        return "This group keeps its files in a shared folder; add files to an item there instead.";
    return attachRefusal(libraryID);
}

/** Add the dropped files at `target`; `recognize`: retrieve the metadata of PDFs (Shift not held). */
export function addDroppedFiles(
    files: DroppedFile[],
    target: FileDropTarget,
    recognize: boolean,
): Promise<void> {
    if (!files.length) return queue;
    const refusal = fileDropRefusal(target.libraryID);
    if (refusal) {
        services.notificationService.notify("warning", refusal);
        return queue;
    }
    const run = async () => {
        let added = 0;
        for (const file of files) {
            try {
                if (await addOne(file, target, recognize)) added++;
            } catch (e) {
                services.logService.error(`Could not add ${file.name}`, "FileDrop", e);
                services.notificationService.notify(
                    "error",
                    `Could not add “${file.name}”: ${e instanceof Error ? e.message : String(e)}`,
                );
            }
        }
        if (added) api().syncSoon(target.libraryID);
    };
    queue = queue.then(run, run);
    return queue;
}

async function addOne(file: DroppedFile, target: FileDropTarget, recognize: boolean): Promise<boolean> {
    const bytes = await file.read();
    const view = new Uint8Array(bytes);
    const contentType = sniffFileType(view) ?? (file.type || "application/octet-stream");
    const { base, extension } = baseName(file.name);
    const isPdf = contentType === "application/pdf";

    if (isPdf && recognize) {
        services.notificationService.notify("info", `Retrieving metadata for “${file.name}”…`);
        const outcome = await retrieve(bytes.slice(0), file.name);
        if (outcome.status === "recognized") {
            const [parent, ...notes] = outcome.items;
            if (!parent) throw new Error("The recognizer gave no item.");
            // As Zotero: the new item in the collections the file was put in.
            parent.collections = target.collectionKey ? [target.collectionKey] : [];
            const written = await api().writeItems(target.libraryID, [parent, ...notes] as ApiItem[]);
            const parentKey = written[0]?.key;
            if (!parentKey)
                throw new Error(written[0]?.message ?? "Zotero refused the new item.");
            await api().attachFile(
                { libraryID: target.libraryID, key: parentKey },
                { bytes: view, contentType, extension: extension || "pdf", title: "PDF", url: "" },
                namePartsOf(parent),
                { title: "PDF", url: "" },
            );
            services.notificationService.notify(
                "success",
                `Added “${typeof parent.title === "string" ? parent.title : file.name}”.`,
            );
            return true;
        }
        await api().standaloneFile(target, {
            bytes: view,
            contentType,
            extension: extension || "pdf",
            title: base,
            url: "",
        });
        services.notificationService.notify(
            "info",
            outcome.status === "no-text"
                ? `“${file.name}” has no text to read (no OCR), so no metadata; added on its own.`
                : `No metadata found for “${file.name}”; added on its own.`,
        );
        return true;
    }

    await api().standaloneFile(target, {
        bytes: view,
        contentType,
        extension: extension || "bin",
        title: base,
        url: "",
    });
    return true;
}

/** The Document Worker's recognizer data, then the port of Zotero's recognizer. */
async function retrieve(bytes: ArrayBuffer, fileName: string) {
    let data: RecognizerData;
    try {
        data = (await workerBridge.documentWorker.getRecognizerData(bytes, true)) as RecognizerData;
    } catch (e) {
        // Zotero: "recognizePDF.couldNotRead".
        services.logService.warn("Could not read the PDF for its metadata", "FileDrop", e);
        return { status: "no-match" as const };
    }
    data.fileName = fileName;
    try {
        return await recognizePdf(data, {
            http,
            parseXml: browserXmlParser,
            lookupIsbn: isbnItem,
        });
    } catch (e) {
        services.logService.warn("Metadata retrieval failed", "FileDrop", e);
        return { status: "no-match" as const };
    }
}

/**
 * An items list as a drop target for files (the collection or library it
 * shows; null: none, as in the trash). `over`: files are dragged over it.
 */
export function useFileDrop(target: FileDropTarget | null) {
    const [over, setOver] = useState(false);
    if (!target) return { over: false, handlers: {} };
    return {
        over,
        handlers: {
            onDragOver: (e: ReactDragEvent) => {
                if (!dragHasFiles(e.dataTransfer)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
                if (!over) setOver(true);
            },
            onDragLeave: (e: ReactDragEvent) => {
                const to = e.relatedTarget as Node | null;
                if (to && e.currentTarget.contains(to)) return;
                setOver(false);
            },
            onDrop: (e: ReactDragEvent) => {
                setOver(false);
                if (!dragHasFiles(e.dataTransfer)) return;
                e.preventDefault();
                e.stopPropagation();
                void addDroppedFiles(droppedFiles(e.dataTransfer), target, !e.shiftKey);
            },
        },
    };
}

/** CollectionPane's `onDropFiles`. */
export function dropFilesOn(
    dataTransfer: DataTransfer,
    target: FileDropTarget,
    shift: boolean,
): void {
    void addDroppedFiles(droppedFiles(dataTransfer), target, !shift);
}
