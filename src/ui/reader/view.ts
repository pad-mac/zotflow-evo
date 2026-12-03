import { ItemView, WorkspaceLeaf } from "obsidian";
import { workerBridge } from "bridge";
import { IframeReaderBridge } from "./bridge";
import { copyAnnotationOnCreate } from "./auto-copy";
import { services } from "services/services";
import { invalidateTagAutocompleteCache } from "ui/search/autocomplete-data";
import { ViewStateService } from "services/view-state-service";
import { openSourceNote } from "utils/viewer";
import { TagEditModal } from "ui/modals/tag-edit";

import type { ViewStateResult } from "obsidian";
import type { AttachmentData, AnnotationData } from "types/zotero-item";
import type { IDBZoteroItem, IDBZoteroKey } from "types/db-schema";
import type {
    AnnotationJSON,
    ColorScheme,
    CreateReaderOptions,
    CustomReaderTheme,
    ReaderNavigation,
} from "types/zotero-reader";
import type { ReaderDocumentLease } from "services/reader-document-cache";
import { getLibraryReaderDocumentKey } from "services/reader-document-cache";
import {
    ZotFlowError,
    ZotFlowErrorCode,
    errorMessage as describeError,
} from "utils/error";
import { pdfFilterKey } from "utils/evo-pdf-filter";
import { runPdfEdit } from "ui/reader/pdf-edit";
import {
    openBookSectionPanel,
    showHeadingMenu,
} from "ui/evo-library/book-section";
import { itemOutline } from "ui/evo-library/item-outline";
import { headingAtPage } from "utils/evo-book-section";
import { fireAndForgetIn } from "utils/fire-and-forget";
import {
    attachReaderChromeControls,
    connectNoteStrip,
    readerChromeOptions,
    requestReaderThemeRefresh,
    stripOnlyChromeOptions,
} from "ui/reader/chrome";
import type { NoteStripSubject } from "ui/reader/chrome";
import { noteLocalEdit } from "services/evo-auto-sync";
import { redirectDuplicateReaderLeaf } from "utils/reader-leaf-navigation";

/** View type identifier for the Zotero cloud reader view. */
import { ZOTERO_READER_VIEW_TYPE } from "ui/reader/view-type";
export { ZOTERO_READER_VIEW_TYPE };

interface ReaderViewState extends Record<string, unknown> {
    libraryID: number;
    itemKey: string;
}

/** Obsidian `ItemView` that embeds the Zotero reader iframe for remote/cloud attachments. */
const ff = fireAndForgetIn("ZoteroReaderView");

/** In-flight setState calls, keyed by `libraryID:itemKey`, to close a race
 * between two concurrent opens of the same attachment. */
const openingReaders = new Map<string, WorkspaceLeaf>();

/** Bridge states in which the view's document is showing or still loading. */
const ACTIVE_BRIDGE_STATES: ReadonlySet<IframeReaderBridge["state"]> = new Set([
    "connecting",
    "bridge-ready",
    "reader-ready",
]);

export class ZoteroReaderView extends ItemView {
    private attachmentItem: IDBZoteroItem<AttachmentData>;
    private keyInfo: IDBZoteroKey;

    private bridge?: IframeReaderBridge;
    private colorScheme: ColorScheme = "light"; // Default to light
    private unsubscribeSyncFinished?: () => void;
    private unsubscribeAnnotationChanged?: () => void;
    /** Actual MD5 of the PDF bytes used to initialise the reader. */
    private fileContentMD5?: string;
    private knownAnnotationIds = new Set<string>();
    private documentLease?: ReaderDocumentLease;
    private closing = false;
    /** Bumped when the document is torn down, so an older in-flight render
     * can tell it has been superseded. */
    private documentGeneration = 0;
    private readerState: ReaderViewState = { libraryID: 0, itemKey: "" };
    /** ZotFlow Evo: where a link asked to go before the reader was open. */
    private pendingNavigation?: ReaderNavigation;

    constructor(leaf: WorkspaceLeaf) {
        super(leaf);
        // ZotFlow Evo: the annotation strip tab (ui/evo-strip) shows the
        // note strip alone, without the header buttons.
        if (this.evoStripOnly()) return;
        this.addAction(
            "notebook-text",
            "Open source note",
            this.handleOpenSourceNote.bind(this),
        );
        // ZotFlow Evo: toolbar, comment popup and note strip toggles.
        attachReaderChromeControls(
            this,
            () => this.bridge,
            () => this.noteStripSubject(),
        );
    }

    /**
     * ZotFlow Evo: true in the annotation strip tab (`EvoStripView`): the
     * reader shows its note strip alone, and this view keeps nothing of the
     * reading position.
     */
    protected evoStripOnly(): boolean {
        return false;
    }

    /** ZotFlow Evo: how this PDF's page filter is kept (`pdfFilterKey()`). */
    private evoFilterKey(): string {
        return pdfFilterKey({
            libraryID: this.attachmentItem.libraryID,
            key: this.attachmentItem.key,
        });
    }

    /** ZotFlow Evo: the attachment shown, for a subclass. */
    protected get evoAttachment(): IDBZoteroItem<AttachmentData> | undefined {
        return this.attachmentItem;
    }

    /** ZotFlow Evo: the reader has opened its document (for a subclass). */
    protected evoReaderOpened(bridge: IframeReaderBridge): void {}

    /**
     * ZotFlow Evo: open the attachment again, as this device now has it
     * (after its file was rewritten, PDF editing).
     */
    protected async evoReload(): Promise<void> {
        const { libraryID, key } = this.attachmentItem;
        await this.teardownReader();
        const item = await workerBridge.dbHelper.getAttachmentItem(
            libraryID,
            key,
        );
        if (!item) return;
        this.attachmentItem = item;
        ff(this.loadDocument(), "Failed to load the edited document");
    }

    /**
     * ZotFlow Evo: the panel for a book section of the part being read (the
     * reader's command): the heading the page belongs to, from the outline
     * the reader has (else the file's, read here).
     */
    async evoBookSection(): Promise<void> {
        const item = this.attachmentItem;
        if (!item || item.raw.data.contentType !== "application/pdf") {
            services.notificationService.notify(
                "info",
                "Book sections are made from PDFs.",
            );
            return;
        }
        const reader = await this.bridge?.evoSectionContext().catch(() => null);
        if (!reader) {
            services.notificationService.notify(
                "info",
                "The PDF is not open yet.",
            );
            return;
        }
        let headings = reader.headings;
        if (!headings) {
            const read = await itemOutline(
                item.libraryID,
                item.key,
                item.raw.data.md5 ?? undefined,
            );
            headings =
                read.state === "ok"
                    ? read.headings.map((h) => ({
                          title: h.title,
                          level: h.level,
                          page: h.page,
                      }))
                    : [];
        }
        const index = headingAtPage(headings, reader.pageIndex);
        const box = this.containerEl.getBoundingClientRect();
        openBookSectionPanel(
            {
                libraryID: item.libraryID,
                attachmentKey: item.key,
                context: {
                    headings,
                    index,
                    pageLabels: reader.pageLabels,
                    pageCount: reader.pageCount,
                },
            },
            { x: box.left + box.width / 2 - 160, y: box.top + 60 },
            this.containerEl.ownerDocument,
            index === null
                ? { first: reader.pageIndex, last: reader.pageIndex }
                : undefined,
        );
    }

    /** ZotFlow Evo: close the document shown (for a subclass). */
    protected async evoCloseDocument(): Promise<void> {
        await this.teardownReader();
        this.attachmentItem = undefined as unknown as IDBZoteroItem<AttachmentData>;
    }

    /** ZotFlow Evo: set while this view tells the others of its own annotation edit. */
    private evoTelling = false;

    /** ZotFlow Evo: other views of the same attachment (a strip tab, a reader) read the edit. */
    private evoTellOthers(annotationKey: string) {
        const item = this.attachmentItem;
        if (!item) return;
        this.evoTelling = true;
        try {
            services.eventHub.annotationChanged.emit(
                item.libraryID,
                annotationKey,
                item.key,
            );
        } finally {
            this.evoTelling = false;
        }
    }

    /** ZotFlow Evo: the item the line above the note strip describes. */
    private noteStripSubject(): NoteStripSubject | undefined {
        const attachment = this.attachmentItem;
        if (!attachment) return undefined;
        return {
            libraryID: attachment.libraryID,
            key: attachment.parentItem || attachment.key,
            fallback: this.getDisplayText(),
        };
    }

    /**
     * Resolve and open the source note linked to this attachment's parent item.
     */
    private async handleOpenSourceNote() {
        if (!this.attachmentItem) return;
        const parentKey =
            this.attachmentItem.parentItem === ""
                ? this.attachmentItem.key
                : this.attachmentItem.parentItem;
        const file = services.indexService.getFileByKey(parentKey);
        if (!file) {
            services.notificationService.notify(
                "warning",
                "No source note found for this item.",
            );
            return;
        }
        await openSourceNote(file, this.app);
    }

    getViewType() {
        return ZOTERO_READER_VIEW_TYPE;
    }

    getDisplayText() {
        return (
            this.attachmentItem?.raw.data.filename ??
            this.attachmentItem?.raw.data.title ??
            "Zotero Reader"
        );
    }

    getIcon() {
        return "book-open";
    }

    /**
     * Use Obsidian-like link handling: absolute URLs open externally,
     * while vault-style links are resolved through the workspace.
     */
    private handleOpenLink(url: string) {
        const href = url.trim();
        if (!href) return;

        // URL with a scheme (https:, file:, mailto:, obsidian:, zotero:, etc.)
        // should be delegated to the host OS/browser.
        if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
            window.open(href, "_blank", "noopener,noreferrer");
            return;
        }

        // Treat scheme-less links as Obsidian/vault links.
        void this.app.workspace.openLinkText(href, "", true);
    }

    async setState(
        state: ReaderViewState,
        result: ViewStateResult,
    ): Promise<void> {
        this.readerState = state;

        // Single-instance guard: reveal an existing reader for this attachment
        // and close the duplicate leaf before any async work starts.
        // (ZotFlow Evo: not for the annotation strip, which may show an
        // attachment open in a reader too.)
        const key = this.readerKey(state);
        const stripOnly = this.evoStripOnly();
        const existing = stripOnly ? null : this.findExistingReaderLeaf(state);
        if (existing && existing !== this.leaf) {
            services.logService.warn(
                `Attachment ${key} is already open; reusing existing reader leaf`,
                "ZoteroReaderView",
            );
            services.notificationService.notify(
                "warning",
                "This attachment is already open. Use the reader's built-in split view to open two views of the same attachment.",
            );
            ff(
                redirectDuplicateReaderLeaf(
                    this.app.workspace,
                    this.leaf,
                    existing,
                ),
                "Failed to redirect a duplicate reader leaf",
            );
            return;
        }

        if (!stripOnly) openingReaders.set(key, this.leaf);
        try {
            // Obsidian calls setState again on an open view (history, layout
            // restore, a link to the same attachment). If this document is
            // already showing or loading, there is nothing to do.
            const current = this.attachmentItem as
                | IDBZoteroItem<AttachmentData>
                | undefined;
            if (
                current?.libraryID === state.libraryID &&
                current.key === state.itemKey &&
                this.bridge &&
                ACTIVE_BRIDGE_STATES.has(this.bridge.state)
            ) {
                await super.setState(state, result);
                return;
            }

            const _keyInfo = await workerBridge.annotation.getKeyInfo(
                services.settings.zoteroapikey,
            );

            if (!_keyInfo) {
                services.logService.error(
                    `Key ${services.settings.zoteroapikey} doesn't exist`,
                    "ZoteroReaderView",
                );
                throw new Error(
                    `Key ${services.settings.zoteroapikey} doesn't exist`,
                );
            }

            if (state.itemKey) {
                const _item = await workerBridge.dbHelper.getAttachmentItem(
                    state.libraryID,
                    state.itemKey,
                );
                if (!_item) {
                    services.logService.error(
                        `Item ${state.itemKey} doesn't exist or is not an attachment`,
                        "ZoteroReaderView",
                    );
                    throw new Error(
                        `Item ${state.itemKey} doesn't exist or is not an attachment`,
                    );
                }
                // Another document in this leaf: the bridge is bound to the
                // old attachment and loadDocument() is about to empty its
                // iframe out of the view, so dispose it first.
                if (this.bridge || this.documentLease) {
                    await this.teardownReader();
                }
                this.attachmentItem = _item;

                this.keyInfo = _keyInfo;
                this.containerEl
                    .getElementsByClassName("view-header-title")[0]
                    ?.setText(
                        this.attachmentItem.raw.data.filename ??
                            this.attachmentItem.raw.data.title ??
                            "Zotero Reader",
                    );
                ff(this.loadDocument(), "Failed to load document");
            }

            await super.setState(state, result);
        } finally {
            if (openingReaders.get(key) === this.leaf) {
                openingReaders.delete(key);
            }
        }
    }

    private readerKey(state: ReaderViewState): string {
        return `${state.libraryID}:${state.itemKey}`;
    }

    /** Find another leaf already showing, or currently opening, this attachment. */
    private findExistingReaderLeaf(state: ReaderViewState): WorkspaceLeaf | null {
        for (const leaf of this.app.workspace.getLeavesOfType(
            ZOTERO_READER_VIEW_TYPE,
        )) {
            if (leaf === this.leaf) continue;
            const leafState = leaf.getViewState().state as
                | Partial<ReaderViewState>
                | null
                | undefined;
            if (
                leafState?.libraryID === state.libraryID &&
                leafState?.itemKey === state.itemKey
            ) {
                return leaf;
            }
        }

        return openingReaders.get(this.readerKey(state)) ?? null;
    }

    private async loadDocument() {
        const container = this.contentEl;
        container.empty();

        const loadingEl = container.createDiv({ cls: "zotflow-loading" });
        loadingEl.setText(`Downloading/Loading ${this.attachmentItem.key}...`);

        // Try force update the source note (ZotFlow Evo: not from the
        // annotation strip, which changes item with every line).
        if (!this.evoStripOnly()) workerBridge.libraryNote
            .triggerUpdate(
                this.attachmentItem.libraryID,
                this.attachmentItem.parentItem !== ""
                    ? this.attachmentItem.parentItem
                    : this.attachmentItem.key,
            )
            .catch((e) => {
                services.logService.error(
                    "Failed to trigger source note update",
                    "ZoteroReaderView",
                    e,
                );

                services.notificationService.notify(
                    "warning",
                    "Failed to auto-update source note",
                );
            });

        ff(this.renderReader(), "Failed to render the reader");
    }

    private async renderReader() {
        const container = this.contentEl;
        let acquiredLease: ReaderDocumentLease | undefined;
        let leaseInstalled = false;
        let readerInitialized = false;
        // Closed, or torn down for another document while this render waited.
        const generation = this.documentGeneration;
        const superseded = () =>
            this.closing || generation !== this.documentGeneration;

        // Resolve initial color scheme based on setting
        const schemeSetting = services.settings.readerColorScheme;
        if (schemeSetting === "light") {
            this.colorScheme = "light";
        } else if (schemeSetting === "dark") {
            this.colorScheme = "dark";
        } else {
            this.colorScheme = getComputedStyle(document.body)
                .colorScheme as ColorScheme;
        }

        try {
            const revision =
                await workerBridge.attachment.getReaderDocumentRevision(
                    this.attachmentItem,
                );
            if (superseded()) return;
            const documentKey = getLibraryReaderDocumentKey(
                this.attachmentItem,
                revision.kind === "external" ? revision : undefined,
            );

            // Create bridge once
            if (!this.bridge) {
                this.bridge = new IframeReaderBridge(
                    container,
                    false,
                    this.attachmentItem,
                );

                // Register event listeners
                this.bridge.onEventType("error", (evt) => {
                    services.logService.error(
                        `Reader error ${evt.code}: ${evt.message}`,
                        "ZoteroReaderView",
                    );
                });

                // Sidebar geometry is not persisted yet — `CreateReaderOptions`
                // has `sidebarOpen`/`sidebarWidth` but nothing writes them to
                // ViewStateService. Kept as debug traces so the hook stays
                // visible for whoever wires that up.
                this.bridge.onEventType("sidebarToggled", (evt) => {
                    services.logService.debug(
                        `Sidebar toggled: ${evt.open}`,
                        "ZoteroReaderView",
                    );
                });

                this.bridge.onEventType("sidebarWidthChanged", (evt) => {
                    services.logService.debug(
                        `Sidebar width changed: ${evt.width}`,
                        "ZoteroReaderView",
                    );
                });

                this.bridge.onEventType("openLink", (evt) => {
                    this.handleOpenLink(evt.url);
                });

                // ZotFlow Evo: the PDF editing menu (pdf-edit.ts).
                this.bridge.onEventType("pdfEditRequest", (evt) => {
                    ff(
                        runPdfEdit(
                            {
                                app: this.app,
                                attachment: this.attachmentItem,
                                reload: () => this.evoReload(),
                            },
                            evt.request,
                        ),
                        "PDF editing failed",
                    );
                });

                // ZotFlow Evo: an outline heading right-clicked in the note
                // strip: "Create book section…" (book-section.ts).
                this.bridge.onEventType("evoHeadingMenu", (evt) => {
                    const item = this.attachmentItem;
                    if (!item) return;
                    const box = this.containerEl
                        .querySelector("iframe")
                        ?.getBoundingClientRect();
                    showHeadingMenu(
                        {
                            libraryID: item.libraryID,
                            attachmentKey: item.key,
                            context: {
                                headings: evt.headings,
                                index: evt.index,
                                pageLabels: evt.pageLabels,
                                pageCount: evt.pageCount,
                            },
                        },
                        {
                            x: (box?.left ?? 0) + evt.x,
                            y: (box?.top ?? 0) + evt.y,
                        },
                        this.containerEl.ownerDocument,
                        true,
                    );
                });

                this.bridge.onEventType("annotationsSaved", (evt) => {
                    ff(
                        this.handleAnnotationsSaved(evt.annotations),
                        "Failed to apply saved annotations",
                    );
                });

                this.bridge.onEventType("annotationsDeleted", (evt) => {
                    ff(
                        this.handleAnnotationsDeleted(evt.ids),
                        "Failed to apply deleted annotations",
                    );
                });

                this.bridge.onEventType("viewStateChanged", (evt) => {
                    this.handleViewStateChanged(evt.state, evt.primary);
                });

                this.bridge.onEventType("saveCustomThemes", (evt) => {
                    services.viewStateService.saveCustomThemes(
                        evt.customThemes as CustomReaderTheme[],
                    );
                });

                this.bridge.onEventType("setLightTheme", (evt) => {
                    this.handleSetTheme("light", evt.theme);
                });

                this.bridge.onEventType("setDarkTheme", (evt) => {
                    this.handleSetTheme("dark", evt.theme);
                });

                //     onOpenTagsPopup: (annotationID, left, top) => {
                // 	this.emit({ type: "openTagsPopup", annotationID, left, top });
                // },
                this.bridge.onEventType("openTagsPopup", (evt) => {
                    void this.handleOpenTagsPopup(evt.annotationID);
                });

                // Observe color scheme changes via Obsidian's css-change event
                // Only monitor when following Obsidian scheme
                if (
                    schemeSetting === "obsidian" ||
                    schemeSetting === "obsidian-theme"
                ) {
                    this.registerEvent(
                        this.app.workspace.on("css-change", () => {
                            if (
                                schemeSetting === "obsidian" ||
                                schemeSetting === "obsidian-theme"
                            ) {
                                const newColorScheme = getComputedStyle(
                                    document.body,
                                ).colorScheme as ColorScheme;
                                if (
                                    newColorScheme &&
                                    newColorScheme !== this.colorScheme
                                ) {
                                    ff(
                                        this.bridge!.setColorScheme(
                                            newColorScheme,
                                        ),
                                        "Failed to set the reader colour scheme",
                                    );
                                    this.colorScheme = newColorScheme;
                                } else if (newColorScheme) {
                                    // ZotFlow Evo: same scheme, new theme colours.
                                    requestReaderThemeRefresh(
                                        this.bridge,
                                        newColorScheme,
                                    );
                                }
                            }
                        }),
                    );
                }
            }

            // Connect and acquire the shared document concurrently. Only the
            // first Reader for this attachment version invokes the worker.
            const leasePromise = services.readerDocumentCache.acquire(
                documentKey,
                async () => {
                    try {
                        return await workerBridge.downloadAttachment(
                            this.attachmentItem,
                        );
                    } catch (e) {
                        services.logService.error(
                            "Failed to download attachment",
                            "ZoteroReaderView",
                            e,
                        );
                        services.notificationService.notify(
                            "error",
                            "Failed to download attachment",
                        );
                        throw e;
                    }
                },
                { reuse: revision.kind !== "volatile" },
            );
            try {
                const [, lease] = await Promise.all([
                    this.bridge.connect(),
                    leasePromise,
                ]);
                acquiredLease = lease;
            } catch (e) {
                // If bridge connection failed first, release the document when
                // its in-flight load eventually settles.
                void leasePromise
                    .then((lease) => lease.release())
                    .catch(() => undefined);
                throw e;
            }

            if (superseded()) {
                acquiredLease.release();
                acquiredLease = undefined;
                return;
            }

            // Get Annotations
            const annotationJson = await workerBridge.annotation.getAnnotations(
                this.attachmentItem,
                services.settings.zoteroapikey,
            );
            // Seed known-annotation set so the initial load isn't auto-copied.
            this.knownAnnotationIds = new Set(
                annotationJson.map((a: AnnotationJSON) => a.id),
            );

            // Another overlapping render may already own the View's lease.
            if (
                superseded() ||
                this.bridge.state !== "bridge-ready" ||
                this.documentLease
            ) {
                acquiredLease.release();
                acquiredLease = undefined;
                return;
            }

            this.documentLease = acquiredLease;
            acquiredLease = undefined;
            leaseInstalled = true;

            const savedViewState = services.viewStateService.getViewState(
                ViewStateService.remoteKey(
                    this.attachmentItem.libraryID,
                    this.attachmentItem.key,
                ),
            );

            const themeDefaults = {
                lightTheme: services.settings.defaultLightTheme,
                darkTheme: services.settings.defaultDarkTheme,
            };

            // User's saved theme takes top priority
            const themeOverrides = {
                lightTheme:
                    savedViewState?.lightTheme ?? themeDefaults.lightTheme,
                darkTheme:
                    savedViewState?.darkTheme ?? themeDefaults.darkTheme,
            };

            const libID = this.attachmentItem.libraryID;
            // Read-only when sync mode is read-only
            const isReadOnly = services.libraryCache.isReadOnly(libID);

            const autoDisable =
                services.settings.autoDisableNoteImageTextTools;
            const opts: Partial<CreateReaderOptions> = {
                annotations: annotationJson,
                primaryViewState: this.evoStripOnly()
                    ? undefined
                    : savedViewState?.primaryViewState,
                colorScheme: this.colorScheme,
                customThemes: services.viewStateService.getCustomThemes(),
                autoDisableNoteTool: autoDisable,
                autoDisableTextTool: autoDisable,
                autoDisableImageTool: autoDisable,
                fontFamily: services.settings.epubFontFamily || undefined,
                ...(this.evoStripOnly()
                    ? stripOnlyChromeOptions()
                    : readerChromeOptions(this.evoFilterKey())),
                // ZotFlow Evo: open where a link pointed, not where reading stopped.
                ...(this.pendingNavigation
                    ? { location: this.pendingNavigation }
                    : {}),
                ...themeOverrides,
                ...(isReadOnly ? { readOnly: true } : {}),
            };

            const contentType = this.attachmentItem.raw.data.contentType;
            let type: "pdf" | "epub" | "snapshot" | "paperclip";
            switch (contentType) {
                case "application/pdf":
                    type = "pdf";
                    break;
                case "application/epub+zip":
                    type = "epub";
                    break;
                case "text/html":
                    type = "snapshot";
                    break;
                default:
                    services.logService.error(
                        `Unknown content type: ${contentType}`,
                        "ZoteroReaderView",
                    );
                    throw new ZotFlowError(
                        ZotFlowErrorCode.UNKNOWN,
                        `Unknown content type: ${contentType}`,
                        "ZoteroReaderView",
                        {
                            attachmentItem: this.attachmentItem,
                        },
                    );
            }

            const authorName =
                this.attachmentItem.raw.library.type === "group"
                    ? this.keyInfo.username || ""
                    : "";

            this.fileContentMD5 = this.documentLease.contentMD5;
            await this.bridge.initReader({
                data: { buf: null, url: this.documentLease.url },
                contentMD5: this.documentLease.contentMD5,
                type: type,
                authorName,
                ...opts,
            });
            readerInitialized = true;
            if (superseded()) return;

            // ZotFlow Evo: the line above the note strip; a link that arrived
            // while the document was opening.
            connectNoteStrip(
                this.bridge,
                this.noteStripSubject(),
                this.evoStripOnly() ? undefined : this.evoFilterKey(),
            );
            this.evoReaderOpened(this.bridge);
            this.finishPendingNavigation(opts.location);

            // Subscribe to sync events for live annotation updates
            this.subscribeToSyncEvents();
            this.subscribeToAnnotationChanges();

            // Extract external annotations
            ff(
                this.extractExternalAnnotation(),
                "Failed to extract external annotations",
            );
        } catch (e) {
            acquiredLease?.release();
            // A teardown already released this render's lease, and the view
            // may hold the next document's by now: leave both alone.
            if (superseded()) return;
            if (leaseInstalled && !readerInitialized) {
                this.releaseDocumentLease();
            }
            services.logService.error(
                "Error loading Zotero Reader view",
                "ZoteroReaderView",
                e,
            );
            container.empty();
            const errorMessage = container.createDiv({
                cls: "error-message",
            });
            errorMessage.createDiv().setText("Failed to load Zotero Reader");
            errorMessage
                .createDiv()
                .setText("Error details: " + describeError(e));
        }
    }

    /**
     * ZotFlow Evo: the reader is open. If it was opened at the place a link
     * asked for (`openedAt`), that link is done; one that arrived later is
     * followed now.
     */
    private finishPendingNavigation(openedAt: ReaderNavigation | undefined) {
        const pending = this.pendingNavigation;
        this.pendingNavigation = undefined;
        // A search to open at (full-text search) is not something Zotero's
        // `location` option does: it is sent once the reader is open.
        if (pending && (pending !== openedAt || pending.evoFind))
            this.readerNavigate(pending);
    }

    readerNavigate(navigationInfo: ReaderNavigation) {
        // ZotFlow Evo: asked before the reader is open (a link into a document
        // that was closed): kept, and the document opens there.
        if (!this.bridge || this.bridge.state !== "reader-ready") {
            this.pendingNavigation = navigationInfo;
            return;
        }

        ff(
            this.bridge.navigate(navigationInfo),
            "Failed to navigate the reader",
        );
    }

    getState(): ReaderViewState {
        return this.readerState;
    }

    async onClose() {
        this.closing = true;
        await this.teardownReader();

        // Flush view state on close to ensure latest state is saved
        services.viewStateService.flushViewStateSave();
    }

    /**
     * Dispose the current document: subscriptions, bridge (and its iframe)
     * and the document lease. Any render still in flight for it sees the
     * generation change and stops.
     */
    private async teardownReader(): Promise<void> {
        this.documentGeneration++;
        this.unsubscribeSyncFinished?.();
        this.unsubscribeAnnotationChanged?.();
        this.unsubscribeSyncFinished = undefined;
        this.unsubscribeAnnotationChanged = undefined;
        try {
            if (this.bridge) {
                await this.bridge.dispose();
            }
        } finally {
            this.bridge = undefined;
            this.releaseDocumentLease();
        }

        this.fileContentMD5 = undefined;
        this.knownAnnotationIds.clear();
    }

    private releaseDocumentLease(): void {
        this.documentLease?.release();
        this.documentLease = undefined;
    }

    /**
     * Persist the reader's view state to data.json.
     */
    private handleViewStateChanged(state: unknown, primary: boolean) {
        if (!this.attachmentItem) return;
        // ZotFlow Evo: the annotation strip's hidden pages are not where
        // the user reads.
        if (this.evoStripOnly()) return;

        services.viewStateService.saveViewState(
            ViewStateService.remoteKey(
                this.attachmentItem.libraryID,
                this.attachmentItem.key,
            ),
            primary,
            state as Record<string, unknown>,
        );

        // Keep the bridge's replay cache current. If Obsidian reparents this
        // panel (split / pop-out) the iframe reloads and the bridge re-inits the
        // reader from that cache — without this it would jump back to wherever
        // the file was when it was opened.
        this.bridge?.updateReaderOpts(
            primary
                ? { primaryViewState: state as Record<string, unknown> }
                : { secondaryViewState: state as Record<string, unknown> },
        );
    }

    /**
     * Refresh annotations in the reader when a sync that covers this
     * attachment's library completes.
     */
    private subscribeToSyncEvents() {
        // Avoid double-subscribe
        this.unsubscribeSyncFinished?.();

        this.unsubscribeSyncFinished = services.eventHub.syncFinished.subscribe(
            (task) => {
                if (task.status !== "completed") return;

                // Check if the sync covers this attachment's library
                const taskLibId = task.input?.["libraryId"];
                if (
                    taskLibId !== undefined &&
                    taskLibId !== this.attachmentItem.libraryID
                ) {
                    return; // Sync was for a different library
                }

                // ZotFlow Evo: this library's sync failed (offline): nothing
                // came in, so nothing to read again.
                if (
                    task.result?.errors?.some(
                        (e) => e.libraryID === this.attachmentItem.libraryID,
                    )
                )
                    return;

                services.logService.info(
                    `Sync completed — refreshing reader annotations (task ${task.id})`,
                    "ZoteroReaderView",
                );
                this.refreshAfterSync();
            },
        );
    }

    /**
     * ZotFlow Evo: the attachment, its annotations and the file's own
     * annotations read again after a sync — one run at a time; syncs ending
     * meanwhile get one more run after it (they used to pile up).
     */
    private syncRefreshRunning = false;
    private syncRefreshAgain = false;
    private refreshAfterSync() {
        if (this.syncRefreshRunning) {
            this.syncRefreshAgain = true;
            return;
        }
        this.syncRefreshRunning = true;
        const run = async () => {
            // Any metadata changes from sync (e.g. MD5, filename).
            await this.refreshAttachmentItem();
            await Promise.all([
                this.refreshAnnotationsFromDB().catch((e: unknown) =>
                    services.logService.error(
                        "Failed to refresh reader annotations after sync",
                        "ZoteroReaderView",
                        e,
                    ),
                ),
                // The file may have changed.
                this.extractExternalAnnotation().catch((e: unknown) =>
                    services.logService.error(
                        "Failed to re-extract external annotations",
                        "ZoteroReaderView",
                        e,
                    ),
                ),
            ]);
        };
        ff(
            run().finally(() => {
                this.syncRefreshRunning = false;
                if (!this.syncRefreshAgain) return;
                this.syncRefreshAgain = false;
                this.refreshAfterSync();
            }),
            "Failed to refresh the attachment after sync",
        );
    }

    /**
     * Subscribe to annotation-changed events (fired when the user edits
     * an ANNO region in the markdown source note).  The upstream editor
     * sync plugin already debounces at 2 s, so we refresh immediately.
     */
    private subscribeToAnnotationChanges() {
        this.unsubscribeAnnotationChanged?.();

        this.unsubscribeAnnotationChanged =
            services.eventHub.annotationChanged.subscribe(
                (libraryID, _annotationKey, parentItemKey) => {
                    if (this.evoTelling) return;
                    if (libraryID !== this.attachmentItem.libraryID) return;
                    if (parentItemKey !== this.attachmentItem.key) return;

                    this.refreshAnnotationsFromDB().catch((e) => {
                        services.logService.error(
                            "Failed to refresh reader annotations after markdown edit",
                            "ZoteroReaderView",
                            e,
                        );
                    });
                },
            );
    }

    /**
     * Re-read annotations from IDB and push them to the reader iframe
     * without tearing down the bridge.
     */
    private async refreshAnnotationsFromDB() {
        if (!this.bridge || this.bridge.state !== "reader-ready") return;

        const annotations = await workerBridge.annotation.getAnnotations(
            this.attachmentItem,
            services.settings.zoteroapikey,
        );

        await this.bridge.refreshAnnotations(annotations);
    }

    /**
     * Refresh the in-memory attachmentItem from IDB to pick up any
     * metadata changes (e.g. MD5, filename) after a sync.
     */
    private async refreshAttachmentItem() {
        const freshItem = await workerBridge.dbHelper.getAttachmentItem(
            this.attachmentItem.libraryID,
            this.attachmentItem.key,
        );
        if (freshItem) {
            this.attachmentItem = freshItem;
        }
    }

    private async extractExternalAnnotation() {
        const isPDF =
            this.attachmentItem.raw.data.contentType === "application/pdf";
        if (!isPDF) return;

        const currentMD5 =
            this.attachmentItem.raw.data.md5 || this.fileContentMD5;
        const lastExtractionMD5 =
            this.attachmentItem.externalAnnotationExtractionFileMD5;

        // Fast pre-check: only skip when server MD5 is available and matches.
        if (currentMD5 && currentMD5 === lastExtractionMD5) {
            services.logService.log(
                "debug",
                "Skipping annotation extraction (MD5 match)",
                "ZoteroReaderView",
            );
            return;
        }

        try {
            const annotations = await workerBridge.extractExternalAnnotations([
                {
                    libraryID: this.attachmentItem.libraryID,
                    itemKey: this.attachmentItem.key,
                    precomputedMD5: this.fileContentMD5,
                },
            ]);

            // The worker has atomically reconciled imported/deleted rows and
            // the source MD5. Replace the Reader snapshot from IDB so both
            // additions and removals become visible together.
            await this.refreshAnnotationsFromDB();

            // Refresh the in-memory extraction MD5 from IDB so subsequent
            // calls within the same session can skip via the fast pre-check.
            await this.refreshAttachmentItem();

            services.logService.log(
                "debug",
                `External annotations extracted: ${annotations.length}`,
                "ZoteroReaderView",
            );
        } catch (e) {
            services.logService.error(
                "Failed to extract external annotations",
                "ZoteroReaderView",
                e,
            );
            services.notificationService.notify(
                "error",
                "Failed to extract external annotations",
            );
        }
    }

    /**
     * Persist a theme choice to the view state.
     */
    private handleSetTheme(kind: "light" | "dark", theme: unknown) {
        if (!this.attachmentItem) return;
        services.viewStateService.saveTheme(
            ViewStateService.remoteKey(
                this.attachmentItem.libraryID,
                this.attachmentItem.key,
            ),
            kind,
            theme,
        );
    }

    /**
     * Handle saved/updated annotations
     */
    private async handleAnnotationsSaved(annotations: AnnotationJSON[]) {
        try {
            await workerBridge.annotation.saveAnnotations(
                this.attachmentItem,
                this.keyInfo,
                annotations,
            );
        } catch (e) {
            services.logService.error(
                "Failed to save annotations",
                "ZoteroReaderView",
                e,
            );
            services.notificationService.notify(
                "error",
                "Failed to save annotations",
            );
        }

        // ZotFlow Evo: upload shortly after the last change; other views of
        // this attachment read it.
        if (annotations.length) {
            noteLocalEdit(this.attachmentItem.libraryID);
            this.evoTellOthers(annotations[0]!.id);
        }

        // Auto-copy newly created annotations (creation only — skips edits).
        const created = annotations.filter(
            (a) => !this.knownAnnotationIds.has(a.id),
        );
        // Update the known set for both newly-created and re-saved annotations
        // so subsequent edits aren't mistaken for creations.
        for (const a of annotations) this.knownAnnotationIds.add(a.id);
        if (created.length > 0) {
            const parentKey =
                this.attachmentItem.parentItem === ""
                    ? this.attachmentItem.key
                    : this.attachmentItem.parentItem;
            const sourceNotePath =
                services.indexService.getFileByKey(parentKey)?.path;
            for (const annotation of created) {
                await copyAnnotationOnCreate(annotation, {
                    sourceNotePath,
                    parentItemKey: parentKey,
                    libraryID: this.attachmentItem.libraryID,
                    attachmentKey: this.attachmentItem.key,
                });
            }
        }
    }

    /**
     * Handle deleted annotations
     */
    private async handleAnnotationsDeleted(ids: string[]) {
        try {
            await workerBridge.annotation.deleteAnnotations(
                this.attachmentItem,
                ids,
            );
        } catch (e) {
            services.logService.error(
                "Failed to delete annotations",
                "ZoteroReaderView",
                e,
            );
            services.notificationService.notify(
                "error",
                "Failed to delete annotations",
            );
        }
        // ZotFlow Evo: upload shortly after the last change; other views of
        // this attachment read it.
        if (ids.length) {
            noteLocalEdit(this.attachmentItem.libraryID);
            this.evoTellOthers(ids[0]!);
        }
    }

    /**
     * Open the tag editor for a single annotation when the reader requests it.
     * Tags are persisted via the shared `TagService.setItemTags` (annotations
     * are regular items in IDB), then pushed back to the reader and the owning
     * source note is re-rendered when one exists.
     */
    private async handleOpenTagsPopup(annotationID: unknown) {
        if (!this.attachmentItem) return;

        const annotationKey = String(annotationID);
        const libraryID = this.attachmentItem.libraryID;

        try {
            const annoItem = await workerBridge.dbHelper.getItem(
                libraryID,
                annotationKey,
            );
            if (!annoItem || annoItem.itemType !== "annotation") {
                services.notificationService.notify(
                    "warning",
                    "Annotation not found.",
                );
                return;
            }

            const data = annoItem.raw.data;
            const current = data.tags ?? [];
            const all = await workerBridge.tag.getTagNames();

            new TagEditModal(this.app, {
                itemTitle: this.describeAnnotation(data),
                initialTags: current,
                suggestions: all,
                onSave: async (tags) => {
                    await workerBridge.tag.setItemTags(
                        libraryID,
                        annotationKey,
                        tags,
                    );
                    invalidateTagAutocompleteCache();

                    // Push updated tags back into the reader iframe.
                    await this.refreshAnnotationsFromDB();

                    // Re-render the owning source note if one already exists
                    // (never create a new one here).
                    const paperKey =
                        this.attachmentItem.parentItem !== ""
                            ? this.attachmentItem.parentItem
                            : this.attachmentItem.key;
                    try {
                        if (services.indexService.getFileByKey(paperKey)) {
                            await workerBridge.libraryNote.triggerUpdate(
                                libraryID,
                                paperKey,
                                { forceUpdateContent: true },
                            );
                        }
                    } catch {
                        // Index not ready / no note — ignore.
                    }

                    // services.notificationService.notify(
                    //     "success",
                    //     "Tags updated.",
                    // );
                },
            }).open();
        } catch (e) {
            services.logService.error(
                "Failed to open annotation tag editor",
                "ZoteroReaderView",
                e,
            );
            services.notificationService.notify(
                "error",
                "Failed to open tag editor.",
            );
        }
    }

    /**
     * Build a short, human-readable label for an annotation to show as the
     * tag-editor subtitle (e.g. `Highlight: "some text"`).
     */
    private describeAnnotation(data: AnnotationData): string {
        const type = data.annotationType || "annotation";
        const label = type.charAt(0).toUpperCase() + type.slice(1);
        const text = (
            data.annotationText ||
            data.annotationComment ||
            ""
        ).trim();
        if (!text) return label;
        const truncated = text.length > 80 ? text.slice(0, 80) + "…" : text;
        return `${label}: ${truncated}`;
    }
}
