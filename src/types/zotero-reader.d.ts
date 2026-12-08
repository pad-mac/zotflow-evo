import { ZotFlowSettings } from "settings/types";
import type {
    MarkdownEditorProps,
    EmbeddableMarkdownEditor,
} from "ui/editor/markdown-editor";

/** Reader color scheme. */
export type ColorScheme = "light" | "dark";

/** Configuration object for initializing the embedded Zotero reader iframe. */
export interface CreateReaderOptions {
    data: { buf: Uint8Array; url: null } | { buf: null; url: string };
    type: string;
    platform?: string;

    password?: string;
    /** Digest of these exact opened bytes, when already computed during download. */
    contentMD5?: string;
    preview?: boolean;
    colorScheme?: ColorScheme;
    customThemes?: CustomReaderTheme[];
    lightTheme?: string;
    darkTheme?: string;

    annotations?: AnnotationJSON[];
    authorName?: string;
    sidebarOpen?: boolean;
    sidebarWidth?: number;
    primaryViewState?: Record<string, unknown>;
    secondaryViewState?: Record<string, unknown>;
    readOnly?: boolean;
    autoDisableNoteTool?: boolean;
    autoDisableTextTool?: boolean;
    autoDisableImageTool?: boolean;
    fontFamily?: string;
    /** ZotFlow Evo: start with the reader toolbar hidden. */
    toolbarHidden?: boolean;
    /** ZotFlow Evo: the note strip beside a PDF or a snapshot. */
    noteStrip?: ReaderNoteStrip;
    /**
     * Where the document opens, instead of where it was last read (Zotero's
     * own option; ZotFlow Evo passes it for links into a document that is not open yet).
     */
    location?: ReaderNavigation;
}

/** ZotFlow Evo: what the head of the note strip shows. */
export type NoteStripBanner =
    | string
    | {
          authors?: string;
          /** The names one by one: each opens that person's note. */
          authorList?: string[];
          year?: string;
          title?: string;
      };

/** ZotFlow Evo: settings of the note strip beside a PDF or a snapshot. */
export interface ReaderNoteStrip {
    visible?: boolean;
    /**
     * List mode: comments one below the other, not beside their place on the
     * page. Beside a snapshot the strip is always a list.
     */
    collapsed?: boolean;
    /** Width in pixels. */
    width?: number;
    /**
     * Pinned above the strip: the authors and year on one line, the title on
     * the next. A text is shown as the title; "" for none.
     */
    banner?: NoteStripBanner;
    /** List the highlights themselves too, not only comments. */
    highlights?: boolean;
    /** ZotFlow Evo: how the entries look (settings, "Note strip appearance"). */
    appearance?: {
        /** Quotation marks round the text of highlights. */
        quotes?: boolean;
        /** Opacity of the text of highlights (0.3 … 1). */
        highlightOpacity?: number;
        /** Room between entries in pixels (12 as before). */
        spacing?: number;
        /** The highlight / underline switch in the colour bubble over a selection (hidden unless set). */
        toolToggle?: boolean;
        /** ZotFlow Evo: text size of the strip and its head, in pixels (13 when not given). */
        fontSize?: number;
        /**
         * ZotFlow Evo: who made a highlight, after its text (group
         * libraries; after a comment always). Kept per vault on this device.
         */
        authorsOnHighlights?: boolean;
    };
    /**
     * The Obsidian view's header buttons, shown in the strip's head while
     * the header is hidden (a click comes back as `noteStripAction`).
     */
    actions?: NoteStripAction[];
    /**
     * This PDF's page filter (KOReader units, see utils/evo-pdf-filter.ts);
     * null: none kept for it (one written into the PDF is used).
     */
    pdfFilter?: {
        contrast: number;
        whiteThreshold: number;
        saturation: number;
    } | null;
    /**
     * The strip alone (the annotation strip tab): the document is loaded but
     * not shown; entries open in a reader (`noteStripOpen`).
     */
    stripOnly?: boolean;
}

/** ZotFlow Evo: a header button of the reader view, mirrored in the note strip. */
export interface NoteStripAction {
    id: string;
    title: string;
    /** The icon as Obsidian drew it (SVG markup). */
    icon: string;
}

/** ZotFlow Evo: what else the reader says about a drag it starts. */
export interface ReaderDragExtra {
    /** "comment": a comment dragged out of the note strip. */
    evoSource?: "comment";
}

/** Discriminated union of all events the reader iframe can emit to the parent. */
export type ChildEvents =
    | { type: "error"; code: string; message: string }
    | { type: "addToNote" }
    | { type: "annotationsSaved"; annotations: AnnotationJSON[] }
    | { type: "annotationsDeleted"; ids: string[] }
    | { type: "viewStateChanged"; state: unknown; primary: boolean }
    /** ZotFlow Evo: a note strip setting was changed in the strip itself. */
    | { type: "noteStripChanged"; settings: ReaderNoteStrip }
    /** ZotFlow Evo: a mirrored header button was clicked in the note strip, at x/y of the reader's document. */
    | { type: "noteStripAction"; id: string; x: number; y: number }
    | { type: "noteStripOpen"; location: Record<string, unknown> }
    /** `back`: the reader can go back to where it was before a jump (ZotFlow Evo). */
    | {
          type: "pageInfo";
          label: string;
          index: number;
          count: number;
          back?: boolean;
          /** ZotFlow Evo: whether it can go forward again (after going back). */
          forward?: boolean;
      }
    /** ZotFlow Evo: an outline heading right-clicked in the note strip (x/y in the reader's document). */
    | {
          type: "evoHeadingMenu";
          headings: { title: string; level: number; page: number }[];
          index: number;
          pageLabels: string[];
          pageCount: number;
          x: number;
          y: number;
      }
    | { type: "pdfEditRequest"; request: PdfEditRequest }
    | {
          type: "openTagsPopup";
          annotationID: unknown;
          left: number;
          top: number;
      }
    | { type: "closePopup"; data: unknown }
    | { type: "openLink"; url: string }
    | { type: "sidebarToggled"; open: boolean }
    | { type: "sidebarWidthChanged"; width: number }
    | {
          type: "setDataTransferAnnotations";
          dataTransfer: unknown;
          annotations: unknown;
          fromText: unknown;
      }
    | {
          type: "confirm";
          title: string;
          text: string;
          confirmationButtonTitle: string;
      }
    | { type: "rotatePages"; pageIndexes: unknown; degrees: unknown }
    | { type: "deletePages"; pageIndexes: unknown; degrees: unknown }
    | { type: "toggleContextPane" }
    | { type: "textSelectionAnnotationModeChanged"; mode: unknown }
    | { type: "saveCustomThemes"; customThemes: unknown }
    | { type: "setLightTheme"; theme: unknown }
    | { type: "setDarkTheme"; theme: unknown };

/**
 * A place in the document, in both directions: the reader hands one out for
 * the current selection, and the parent hands one back to move the reader.
 *
 * Only the fields ZotFlow itself reads or writes are named. The rest of the
 * object is Zotero's, and it also arrives verbatim from the `navigation`
 * parameter of a `zotflow://open-attachment` link, so the shape is open.
 */
export interface ReaderNavigation {
    annotationID?: string;
    pageLabel?: string;
    position?: ZoteroPosition;
    [key: string]: unknown;
}

/** Penpal API exposed by the parent (Obsidian) to the reader iframe. */
export type ParentAPI = {
    /** Direct iframe bridge: callbacks stay in-process; only Worker RPC uses Comlink. */
    getSDTPack: (options: {
        password?: string;
        onProgress?: (progress: number) => void;
    }) => Promise<ReaderSDTPackResult>;
    getBlobUrlMap: () => Record<string, string>;
    handleEvent: (evt: ChildEvents) => void;
    isAndroidApp: () => boolean;
    isLocalReader: () => boolean;
    getOrigin: () => string;
    /** Obsidian's own MathJax configuration, handed to the reader verbatim. */
    getMathJaxConfig: () => Record<string, unknown>;
    getStyleSheets: () => StyleSheetList;
    getColorScheme: () => ColorScheme;
    getPluginSettings: () => ZotFlowSettings;
    getLinkToSelection: (
        text: string,
        navigationInfo: ReaderNavigation,
    ) => string;
    handleSetDataTransferAnnotations: (
        dataTransfer: DataTransfer,
        annotations: AnnotationJSON[],
        fromText?: boolean,
        /** ZotFlow Evo */
        extra?: ReaderDragExtra,
    ) => void;
    copyAnnotationCitation: (
        annotations: AnnotationJSON[],
        format: string,
    ) => void;
    createAnnotationEditor: (
        container: HTMLElement,
        options: Partial<MarkdownEditorProps>,
    ) => EmbeddableMarkdownEditor;
    renderMarkdownToContainer: (
        container: HTMLElement,
        text: string,
    ) => { unload: () => void };
    /**
     * ZotFlow Evo: the collections of the open attachment's library, as
     * paths ("Media theory / Kittler"), for the PDF editing menu.
     */
    evoListCollections?: () => Promise<{ key: string; path: string }[]>;
    /** ZotFlow Evo: the languages OCR can read here, and those chosen last. */
    evoOcrLanguages?: () => Promise<{
        installed: { code: string; name: string }[];
        selected: string[];
    }>;
    /** ZotFlow Evo: open the plugin's settings (to install OCR languages). */
    evoOpenOcrSettings?: () => void;
    /**
     * ZotFlow Evo: the item's data editor (abstract, citation key, type,
     * fields) drawn into `container` (in the note strip's head); null for
     * a PDF that is no Zotero item.
     */
    evoMountItemEditor?: (container: HTMLElement) => { unload: () => void } | null;
    /** ZotFlow Evo: why the PDF editing menu is off for this file, or null. */
    evoPdfEditBlocked?: () => string | null;
    /** ZotFlow Evo: the copies of the open PDF kept before edits, newest first. */
    evoPdfBackups?: () => Promise<
        { key: string; at: string; done: string[]; synced: boolean }[]
    >;
};

/** The upstream Reader owns successful SDT results for the lifetime of its document. */
export type ReaderSDTPackResult =
    | {
          ok: true;
          bytes: ArrayBuffer;
          packVersion: number;
          schemaMajorVersion: number;
      }
    | { ok: false; reason: "unavailable" | "failed" };

/** Penpal API exposed by the reader iframe to the parent — init, navigate, annotate, destroy. */
export type ChildAPI = {
    initReader: (opts: CreateReaderOptions) => Promise<boolean>;
    setColorScheme: (colorScheme: ColorScheme) => Promise<boolean>;
    addAnnotation: (annotation: AnnotationJSON) => Promise<boolean>;
    refreshAnnotations: (annotations: AnnotationJSON[]) => Promise<boolean>;
    navigate: (navigationInfo: ReaderNavigation) => Promise<boolean>;
    /** ZotFlow Evo */
    setToolbarHidden: (hidden: boolean) => Promise<boolean>;
    /** ZotFlow Evo */
    setNoteStrip: (settings: ReaderNoteStrip) => Promise<boolean>;
    /** ZotFlow Evo: back to where the reader was before a jump (false: nowhere to go). */
    evoNavigateBack: () => Promise<boolean>;
    /** ZotFlow Evo: forward again after going back (false: nowhere to go). */
    evoNavigateForward: () => Promise<boolean>;
    /** ZotFlow Evo: to a page, a page label else its number (false: no document). */
    evoGoToPage: (value: string) => Promise<boolean>;
    /** ZotFlow Evo: opens the page field beside the strip (false: not shown there). */
    evoEditPage: () => Promise<boolean>;
    /** ZotFlow Evo: the outline (null: not read yet), page labels, pages and the page read, for a book section. */
    evoSectionContext: () => Promise<{
        headings: { title: string; level: number; page: number }[] | null;
        pageLabels: string[];
        pageCount: number;
        pageIndex: number;
    } | null>;
    destroy: () => Promise<boolean>;
};

/** Annotation position in a PDF page. */
export interface ZoteroPosition {
    pageIndex: number;
    rects: number[][];
}

/** Union of Zotero annotation kinds. */
export type AnnotationType =
    | "highlight"
    | "underline"
    | "note"
    | "image"
    | "text"
    | "ink"
    | "eraser";

/** Serialized annotation object exchanged between the reader iframe and the plugin. */
export interface AnnotationJSON {
    libraryID?: number;
    /**
     * Attachment item key this annotation belongs to (ZotFlow addition, like
     * libraryID). The reader strips it in transit, so payload builders restore
     * it from the attachment they were opened on.
     */
    parentItem?: string;
    id: string;
    type: AnnotationType;
    /** A `data:image/png;base64,...` URI, split and decoded by saveBase64Image. */
    image?: string;
    isExternal?: boolean;
    authorName?: string;
    isAuthorNameAuthoritative?: boolean;
    lastModifiedByUser?: string | number;
    readOnly?: boolean;
    text?: string | null;
    comment?: string;
    pageLabel?: string;
    color?: string;
    sortIndex?: string;
    position: ZoteroPosition;
    tags: Array<{
        name: string;
        color?: string;
        position?: number;
    }>;
    dateModified: string;
    dateAdded: string;
    dateCreated?: string;
}

/** User-defined reader color theme. */
export interface CustomReaderTheme {
    id: string;
    label: string;
    background: string;
    foreground: string;
}

/**
 * ZotFlow Evo: what the PDF editing menu asks of the plugin (see
 * `src/evo/pdf-edit-panel.js` in the reader and `ui/reader/pdf-edit.ts`).
 */
export interface PdfEditRequest {
    /** Recognize the text of the pages without drawn text, in these languages. */
    ocr?: { languages: string[] };
    /** Cut pages in two: fractions of each page's width as shown. */
    split?: { shared: number; pages: Record<string, number> };
    /**
     * Turn tilted pages level: true, measured by the plugin after any split
     * (since beta.12); or degrees by page (positive: lines go down to the
     * right), as the reader measured until beta.11.
     */
    straighten?: Record<string, number> | boolean;
    /** New page labels: ranges by the page they start on (0-based, before a split). */
    pageLabels?: { start: number; style: "D" | "r"; first?: number }[];
    /** A new outline (pages 0-based, before a split); [] removes it. */
    outline?: { title: string; page: number; level: number }[];
    /** Put back the copy kept before an edit (its attachment key in the trash). */
    revert?: string;
    removeOutline?: boolean;
    /** Copy pages (0-based) into a new PDF in a collection. */
    extract?: { pages: number[]; collectionKey: string | null; open: boolean };
    /** The page filter, written into the PDF whenever it is rewritten. */
    pageFilter?: { contrast: number; whiteThreshold: number; saturation: number };
    /** Rewrite the PDF only to store the page filter. */
    saveFilter?: boolean;
}
