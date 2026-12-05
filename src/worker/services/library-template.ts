import { Liquid } from "liquidjs";
import type { AnyIDBZoteroItem, IDBZoteroItem } from "types/db-schema";
import { db, getCombinations } from "db/db";
import { Zotero_Item_Types } from "types/zotero-item-const";
import type {
    ItemTemplateContext,
    NoteTemplateContext,
    AnnotationTemplateContext,
    AttachmentTemplateContext,
    RelatedItemTemplateContext,
} from "types/template-context";
import type { IParentProxy } from "bridge/types";
import type { AttachmentData, NoteData } from "types/zotero-item";
import type { ZotFlowSettings } from "settings/types";
import { ZotFlowError, ZotFlowErrorCode } from "utils/error";
import {
    zoteroLibraryPrefix,
    zoteroOpenPdfUri,
    zoteroSelectItemUri,
} from "utils/zotero-uri";
import { getAnnotationJson } from "db/annotation";
import { itemTreeFingerprint } from "db/sync/commit";
import type { AnnotationJSON } from "types/zotero-reader";
import { zoteroToZotflowLinks } from "worker/convert/note-links";
import { createDbNoteLinkResolver } from "./note-link-resolver";
import type { DbHelperService } from "./db-helper";
import type { ConvertService } from "./convert";
import type { Html2MdOptions } from "worker/convert";
import type { NotePathService } from "./note-path";
import type { CitationTemplateInput } from "services/citation-service";
import type { CslRenderWorkerService } from "./csl-render";
import type { ZoteroAPIService } from "./zotero";
import type {
    CiteProps,
    CSLItem,
    OutputFormat,
    RenderOptions,
} from "worker/csl";
import { buildItemMetadata } from "utils/zotero-fields";
import {
    isManagedProperty,
    mergeRemoved,
    noteProperties,
    parseNoteData,
    propertiesYaml,
    renderAnnotations,
    serializeNoteData,
} from "utils/evo-source-note";
import { normalizeListCallouts } from "utils/evo-list-callouts";
import { attachmentKind, choosePrimaryAttachment } from "utils/evo-library-model";
import { ZOTERO_FIELDS } from "types/zotero-base-fields";
import { ITEM_TYPE_CREATORS } from "types/zotero-csl-schema";
import { mainTitle } from "utils/evo-footnotes";
import type { NoteAnnotation, NoteOutline, RenderFile } from "utils/evo-source-note";
import type { OutlineHeading } from "utils/evo-outline-list";
import {
    mandatoryKeyHint,
    previewResult,
    renderFragment,
    renderLiquid,
    renderTemplateFrontmatter,
    splitFrontmatter,
    strictFilterEngine,
    trimmedStart,
    zfEnv,
    type LiquidFilterScope,
} from "./liquid-support";
import { describeTemplateScope } from "./template-variables";
import type {
    TemplatePreviewResult,
    TemplateVariables,
} from "types/template-preview";
import {
    mergeTemplateFrontmatter,
    withMandatoryFirst,
} from "utils/template-frontmatter";

/**
 * The built-in source note (ZotFlow Evo, beta.15): properties for every
 * field with a value, the annotations as a tagged list under the PDF's
 * outline, removed ones kept struck through, and a hidden block with what a
 * restore needs (utils/evo-source-note.ts, `evo` in the scope).
 */
const DEFAULT_ITEM_TEMPLATE = `---
{{ evo.yaml }}
---
# {{ item.title }}

{{ evo.header }}
{%- if item.abstractNote %}

## Abstract

{{ item.abstractNote }}
{%- endif %}
{%- if item.notes.length > 0 %}

# Notes
{%- for note in item.notes %}

{{ note.note | html2md | wrap_editable: "NOTE", note.key }}
{%- endfor %}
{%- endif %}
{%- if evo.annotations != "" %}

{{ evo.annotations }}
{%- endif %}

{{ evo.data }}
`;

const FALLBACK_WIKILINK_TEMPLATE = `{%- if annotations.size > 0 -%}{%- for annotation in annotations -%}
[[{{ notePath }}#^{{ annotation.key }}|{{ item.creators[0].name | default: "Unknown" }} ({{ item.year }}), p. {{ annotation.pageLabel }}]]{% if forloop.last == false %}, {% endif %}{%- endfor -%}{%- else -%}
[[{{ notePath }}|{{ item.creators[0].name | default: "Unknown" }} ({{ item.year }})]] {%- endif -%}`;

const FALLBACK_PANDOC_TEMPLATE =
    "[@{{ item.citationKey | default: item.key }}{% if annotations.size > 0 %}{% assign pages = annotations | map: 'pageLabel' | compact | uniq | join: ', ' %}{% if pages != empty %}, pp. {{ pages }}{% endif %}{% endif %}]";

const FALLBACK_FOOTNOTE_REF_TEMPLATE =
    "[^{{ item.citationKey | default: item.key }}]";

const FALLBACK_FOOTNOTE_TEMPLATE = `[^{{ item.citationKey | default: item.key }}]: {% if item.creators.length > 1 -%}
{{ item.creators[0].name }} et al. {%- elsif item.creators.length == 1 -%}
 {{ item.creators[0].name }} {%- else -%}
Unknown Author {%- endif -%}, *{{ item.title }}* ({{ item.year }}).`;

/** The citation formats, each with its own template setting. */
export type CitationTemplateFormat = "pandoc" | "wikilink" | "footnote" | "footnote-ref";

/** Built-in templates, used while a citation template setting is empty. */
const FALLBACK_CITATION_TEMPLATES: Record<CitationTemplateFormat, string> = {
    pandoc: FALLBACK_PANDOC_TEMPLATE,
    wikilink: FALLBACK_WIKILINK_TEMPLATE,
    "footnote-ref": FALLBACK_FOOTNOTE_REF_TEMPLATE,
    footnote: FALLBACK_FOOTNOTE_TEMPLATE,
};

/** The setting that holds each format's template. */
const CITATION_TEMPLATE_SETTINGS = {
    pandoc: "citationPandocTemplate",
    wikilink: "citationWikilinkTemplate",
    "footnote-ref": "citationFootnoteRefTemplate",
    footnote: "citationFootnoteTemplate",
} as const satisfies Record<CitationTemplateFormat, keyof ZotFlowSettings>;

// Matches http(s)://zotero.org/{users|groups}/<id>/items/<KEY>
const ZOTERO_URI_RE =
    /^https?:\/\/zotero\.org\/(?:users|groups)\/(\d+)\/items\/([A-Z0-9]+)$/i;

// Valid `format:` values for the citation/bibliography filters.
const CSL_OUTPUT_FORMATS = new Set([
    "text",
    "html",
    "markdown",
    "markdown-pure",
]);

/** Root scope handed to Liquid when rendering a source note. */
interface ItemRenderContext {
    item: ItemTemplateContext;
    settings: ZotFlowSettings;
    /** ZotFlow Evo: the list-format note's parts (a template that uses `evo.`). */
    evo?: EvoNoteContext;
    __zfReadOnlyKeys: Set<string>;
    __zfZoteroLibPrefix: string;
}

/** Root scope handed to Liquid when rendering a citation. */
interface CitationRenderContext {
    item: ItemTemplateContext;
    notePath: string;
    annotations?: AnnotationTemplateContext[];
}

/** Identity fields the link filters need; every template context supplies them. */
interface LinkableItem {
    key: string;
    libraryID: number;
    parentItem?: string;
}

/** LiquidJS template engine for rendering library (Zotero) item source notes. */
/** Options of the source-note and citation engine. */
const ENGINE_OPTIONS = {
    extname: ".md",
    greedy: false,
    globals: {
        newline: "\n",
    },
};

/** ZotFlow Evo: the list-format note's parts in the template's scope. */
interface EvoNoteContext {
    /** The properties as YAML lines. */
    yaml: string;
    /** Creators, year and the links to the PDF and to Zotero, on one line. */
    header: string;
    /** "# Annotations" and what is under it; "" without annotations. */
    annotations: string;
    /** The hidden data block. */
    data: string;
}

const ZOTERO_FIELD_SET: ReadonlySet<string> = new Set(ZOTERO_FIELDS);
const CREATOR_ROLES: ReadonlySet<string> = new Set(
    Object.values(ITEM_TYPE_CREATORS).flat(),
);

/** Today on this device, YYYY-MM-DD. */
function localDay(): string {
    const d = new Date();
    const two = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export class LibraryTemplateService {
    private engine: Liquid;
    /** The engine for previews: unknown filters are errors there (`strictFilterEngine`). */
    private previewEngine: Liquid;

    constructor(
        private settings: ZotFlowSettings,
        private parentHost: IParentProxy,
        private dbHelper: DbHelperService,
        private notePathService: NotePathService,
        private convertService: ConvertService,
        private cslRender: CslRenderWorkerService,
        private zotero: ZoteroAPIService,
    ) {
        this.initialize();
    }

    /** `Liquid.parseAndRender` is typed `any`; every template here is text. */
    private async render(template: string, scope: object): Promise<string> {
        return renderLiquid(this.engine, template, scope);
    }

    initialize() {
        this.engine = new Liquid(ENGINE_OPTIONS);
        this.engine.registerFilter("process_nav_info", (input: string) => {
            const navInfo = {
                annotationID: input,
            };
            return encodeURIComponent(JSON.stringify(navInfo));
        });
        // Link helpers — emit either a ZotFlow protocol URL (opens the built-in
        // reader / source note) or a native Zotero URL. The target is chosen
        // per call via a filter argument.
        const resolveTarget = (arg: unknown): "zotflow" | "zotero" =>
            String(arg).toLowerCase() === "zotero" ? "zotero" : "zotflow";
        const getZoteroPrefix = (scope: LiquidFilterScope): string =>
            zfEnv(scope).__zfZoteroLibPrefix || "library";
        this.engine.registerFilter(
            "annotation_link",
            function (
                this: LiquidFilterScope,
                anno: LinkableItem | null | undefined,
                target?: string,
            ): string {
                if (!anno) return "";
                if (resolveTarget(target) === "zotero") {
                    const prefix = getZoteroPrefix(this);
                    return zoteroOpenPdfUri(
                        prefix,
                        anno.parentItem || "",
                        anno.key,
                    );
                }
                return `obsidian://zotflow?type=open-annotation&libraryID=${anno.libraryID}&key=${anno.key}`;
            },
        );
        this.engine.registerFilter(
            "attachment_link",
            function (
                this: LiquidFilterScope,
                att: LinkableItem | null | undefined,
                target?: string,
            ): string {
                if (!att) return "";
                if (resolveTarget(target) === "zotero") {
                    const prefix = getZoteroPrefix(this);
                    return zoteroOpenPdfUri(prefix, att.key);
                }
                return `obsidian://zotflow?type=open-attachment&libraryID=${att.libraryID}&key=${att.key}`;
            },
        );
        this.engine.registerFilter(
            "item_link",
            function (
                this: LiquidFilterScope,
                item: LinkableItem | null | undefined,
                target?: string,
            ): string {
                if (!item) return "";
                if (resolveTarget(target) === "zotero") {
                    const prefix = getZoteroPrefix(this);
                    return zoteroSelectItemUri(prefix, item.key);
                }
                return `obsidian://zotflow?type=open-note&libraryID=${item.libraryID}&key=${item.key}`;
            },
        );

        this.engine.registerFilter(
            "wrap_editable",
            /**
             * Wrap content in ZF_<TYPE>_BEG/END markers so the CM6 editable
             * region extension can mount an editable zone.
             *
             * The filter consults a per-render `__zfReadOnlyKeys: Set<string>`
             * stashed on the Liquid context (populated by `prepareItemContext`)
             * to decide whether the region is actually editable.  When the key
             * is in the set (e.g. an external annotation, different author in
             * a group library), the markers are omitted so the content renders
             * as plain locked text.
             *
             * Falls back to wrapping when the set is absent (e.g. preview /
             * citation render paths that don't prep one), preserving the old
             * behaviour for callers that don't opt in.
             */
            function (
                this: LiquidFilterScope,
                input: string,
                type: string,
                key: string,
            ) {
                if (!type || !key) return input;
                const readOnlyKeys = zfEnv(this).__zfReadOnlyKeys;
                if (readOnlyKeys && readOnlyKeys.has(`${type}:${key}`)) {
                    return input;
                }
                // Always block form: markers on their own lines. An inline
                // (single-line) layout was tried and retired — a line
                // starting with `<!--` becomes a CommonMark HTML block, so
                // markdown inside it renders raw in Reading view; `%%`
                // markers avoid that but introduce stray blank lines.
                return `<!-- ZF_${type}_BEG_${key} -->\n${input}\n<!-- ZF_${type}_END_${key} -->`;
            },
        );
        this.engine.registerFilter("html2md", async (input: string) => {
            if (!input) return "";
            const vaultConfig = await this.parentHost.getVaultConfig();
            const opts: Html2MdOptions = {
                annotationImageFolder:
                    this.settings.annotationImageFolder.replace(/\/$/, "") ||
                    undefined,
                strictLineBreaks: vaultConfig.strictLineBreaks,
                // Always on: display-only anchors, unconditionally
                // stripped on save — no risk for a setting to guard.
                linkCitationSpans: true,
            };
            let md = await this.convertService.html2md(input, opts);
            // Display native zotero:// links as ZotFlow links. Runs on the
            // MARKDOWN side: canonical zotero links carry at most one query
            // param (no `&`), so they pass the markdown serializer without
            // escaping, while the multi-param zotflow links we emit here
            // never go through a serializer again.
            if (this.settings.convertNoteLinks) {
                md = await zoteroToZotflowLinks(md, createDbNoteLinkResolver());
            }
            return md;
        });
        // CSL rendering filters. Both take one input or a list; args are an
        // optional positional style shorthand plus kwargs:
        //   {{ item | citation: "ieee" }}
        //   {{ annotation | citation }}   -> cites the annotated item with
        //                                    the page as locator, e.g. (Doe, 2020, p. 5)
        //   {{ items | citation }}        -> ONE cluster: (Doe, 2020; Roe, 2021)
        //   {{ items | bibliography: style: "apa", locale: "de-DE", format: "text" }}
        // A citation list renders as a single cluster and a bibliography list
        // as one batch — sorting/numbering/merging are computed by citeproc
        // over the whole input, so looping in the template would break them.
        // Defaults: style -> settings.cslDefaultStyleId, locale -> style's
        // default-locale -> en-US, format -> settings.cslDefaultFormat.
        // Note: each call is a standalone render, so author disambiguation
        // does not carry across separate citation calls.
        this.engine.registerFilter(
            "citation",
            async (input: unknown, ...args: unknown[]) => {
                const { opts } = this.parseCslRenderArgs(args);
                const refs = Array.isArray(input) ? input : [input];
                if (refs.length === 0) {
                    throw new Error(
                        "The citation filter received an empty item list",
                    );
                }
                const items: CSLItem[] = [];
                const props: (CiteProps | undefined)[] = [];
                let hasProps = false;
                for (let ref of refs) {
                    let p: CiteProps | undefined;
                    if (this.isAnnotationContext(ref)) {
                        const resolved = await this.resolveAnnotationCite(ref);
                        ref = resolved.ref;
                        p = resolved.props;
                    }
                    items.push(await this.getCslJson(ref, "citation"));
                    props.push(p);
                    if (p) hasProps = true;
                }
                return this.cslRender.renderCitation(
                    items,
                    opts,
                    hasProps ? props : undefined,
                );
            },
        );
        this.engine.registerFilter(
            "bibliography",
            async (input: unknown, ...args: unknown[]) => {
                const { opts, join } = this.parseCslRenderArgs(args);
                const items = await this.collectCslItems(input, "bibliography");
                const entries = await this.cslRender.renderBibliography(
                    items,
                    opts,
                );
                return entries.join(join);
            },
        );
        this.previewEngine = strictFilterEngine(this.engine, ENGINE_OPTIONS);
    }

    /** Annotation contexts carry `type` (highlight/ink/...) but no itemType. */
    private isAnnotationContext(
        ref: unknown,
    ): ref is AnnotationTemplateContext {
        return (
            typeof ref === "object" &&
            ref !== null &&
            !("itemType" in ref) &&
            typeof (ref as { type?: unknown }).type === "string" &&
            "pageLabel" in ref
        );
    }

    /**
     * An annotation cites the item it annotates: annotation -> attachment
     * (parentItem) -> top-level item, with the page label as the locator.
     */
    private async resolveAnnotationCite(
        anno: AnnotationTemplateContext,
    ): Promise<{
        ref: { key: string; libraryID: number };
        props?: CiteProps;
    }> {
        if (!anno.parentItem) {
            throw new Error(
                "This annotation has no parent attachment — nothing to cite",
            );
        }
        const attachment = await db.items.get([
            anno.libraryID,
            anno.parentItem,
        ]);
        if (!attachment) {
            throw new ZotFlowError(
                ZotFlowErrorCode.RESOURCE_MISSING,
                "LibraryTemplateService",
                `Attachment not found: ${anno.libraryID}/${anno.parentItem}`,
            );
        }
        if (!attachment.parentItem) {
            throw new Error(
                "This annotation belongs to a standalone attachment — there is no citable item",
            );
        }
        return {
            ref: { key: attachment.parentItem, libraryID: anno.libraryID },
            props: anno.pageLabel
                ? { locator: anno.pageLabel, label: "page" }
                : undefined,
        };
    }

    /**
     * Parse citation/bibliography filter arguments. LiquidJS passes kwargs
     * as 2-element `[key, value]` arrays; anything else positional is
     * treated as the style shorthand.
     */
    private parseCslRenderArgs(args: unknown[]): {
        opts: RenderOptions;
        join: string;
    } {
        const opts: RenderOptions = {};
        let join = "\n\n";
        for (const arg of args) {
            if (Array.isArray(arg) && arg.length === 2) {
                const [key, value] = arg as [unknown, unknown];
                if (value == null) continue;
                if (typeof value !== "string" && typeof value !== "number") {
                    throw new Error(
                        `The "${String(key)}" argument of the citation/bibliography filter must be a string`,
                    );
                }
                const str = String(value);
                switch (key) {
                    case "style":
                        opts.styleId = str;
                        break;
                    case "locale":
                        opts.locale = str;
                        break;
                    case "format":
                        if (!CSL_OUTPUT_FORMATS.has(str)) {
                            throw new Error(
                                `Unknown CSL output format "${str}" — use text, html, markdown or markdown-pure`,
                            );
                        }
                        opts.format = str as OutputFormat;
                        break;
                    case "join":
                        join = str;
                        break;
                    default:
                        throw new Error(
                            `Unknown argument "${String(key)}" for the citation/bibliography filter — supported: style, locale, format, join`,
                        );
                }
            } else if (typeof arg === "string" && arg.trim()) {
                opts.styleId = arg.trim();
            }
        }
        if (!opts.styleId) opts.styleId = this.settings.cslDefaultStyleId;
        return { opts, join };
    }

    /** Resolve filter input (context item object or array) to CSL-JSON items. */
    private async collectCslItems(
        input: unknown,
        filterName: string,
    ): Promise<CSLItem[]> {
        const refs = Array.isArray(input) ? input : [input];
        if (refs.length === 0) {
            throw new Error(
                `The ${filterName} filter received an empty item list`,
            );
        }
        return Promise.all(refs.map((ref) => this.getCslJson(ref, filterName)));
    }

    private async getCslJson(
        ref: unknown,
        filterName: string,
    ): Promise<CSLItem> {
        const key = (ref as { key?: unknown })?.key;
        const libraryID = (ref as { libraryID?: unknown })?.libraryID;
        if (typeof key !== "string" || typeof libraryID !== "number") {
            throw new Error(
                `The ${filterName} filter needs a Zotero item from the template context (an object with key and libraryID)`,
            );
        }
        let item = await db.items.get([libraryID, key]);
        if (!item) {
            throw new ZotFlowError(
                ZotFlowErrorCode.RESOURCE_MISSING,
                "LibraryTemplateService",
                `Item not found: ${libraryID}/${key}`,
            );
        }
        if (
            item.itemType === "attachment" ||
            item.itemType === "note" ||
            item.itemType === "annotation"
        ) {
            throw new Error(
                `Item "${item.title || key}" is a ${item.itemType} — only regular items can be cited`,
            );
        }
        if (!item.csljson) {
            item = await this.backfillCslJson(item);
        }
        return item.csljson as CSLItem;
    }

    /**
     * Fetch and store the CSL-JSON for an item synced before csljson was
     * part of the pull. One-time cost per item — the stored copy is used
     * afterwards.
     */
    private async backfillCslJson(
        item: AnyIDBZoteroItem,
    ): Promise<AnyIDBZoteroItem> {
        const lib = await db.libraries.get(item.libraryID);
        const libraryType = lib?.type === "group" ? "group" : "user";
        let csljson: Record<string, unknown> | undefined;
        try {
            const res = await this.zotero.client
                .library(libraryType, item.libraryID)
                .items()
                .get({
                    itemKey: item.key,
                    include: "data,csljson",
                    includeTrashed: true,
                });
            csljson = (res.raw as { csljson?: Record<string, unknown> }[])[0]
                ?.csljson;
        } catch (e) {
            throw ZotFlowError.wrap(
                e,
                ZotFlowErrorCode.NETWORK_ERROR,
                "LibraryTemplateService",
                `Couldn't fetch citation data for "${item.title || item.key}" — run a sync or check your connection`,
            );
        }
        if (!csljson) {
            throw new ZotFlowError(
                ZotFlowErrorCode.RESOURCE_MISSING,
                "LibraryTemplateService",
                `Zotero returned no citation data for "${item.title || item.key}"`,
            );
        }
        await db.items.update([item.libraryID, item.key], { csljson });
        item.csljson = csljson;
        return item;
    }

    /**
     * ZotFlow Evo: bibliography entries for items, as plain text in the
     * active citation style (CSL settings, "Citation style"): what Zotero's
     * Edit → Copy Bibliography gives. In the style's order.
     */
    async renderBibliographyText(
        items: { libraryID: number; key: string }[],
    ): Promise<string[]> {
        const csl: CSLItem[] = [];
        for (const item of items) csl.push(await this.getCslJson(item, "bibliography"));
        if (!csl.length) return [];
        try {
            return await this.cslRender.renderBibliography(csl, {
                styleId: this.settings.cslDefaultStyleId,
                format: "text",
            });
        } catch (e) {
            throw ZotFlowError.wrap(
                e,
                ZotFlowErrorCode.TEMPLATE_RENDER_ERROR,
                "LibraryTemplateService",
                "Could not render the bibliography",
            );
        }
    }

    /**
     * CSL-JSON for the items behind Pandoc citekeys, as other plugins cite them
     * (`[@citekey]`): an item's `citationKey`, else its Zotero item key — the
     * same rule the citation templates use. Each returned item's `id` is set to
     * the citekey it was asked for. Items synced before csljson was pulled are
     * backfilled once (network); a failure there lists the key as missing.
     *
     * Public through `plugin.api.getCslItems` (see `services/evo-api.ts`).
     */
    async getCslItemsByCitekey(
        citekeys: string[],
    ): Promise<{ items: CSLItem[]; missing: string[] }> {
        const wanted = new Set(citekeys.filter((k) => k.length > 0));
        if (wanted.size === 0) return { items: [], missing: [] };

        const libraryIDs = await this.dbHelper.getFilteredLibraryIDs();
        const citableTypes = Zotero_Item_Types.filter(
            (type) =>
                !(["note", "annotation", "attachment"] as string[]).includes(
                    type,
                ),
        );
        const candidates = await db.items
            .where(["libraryID", "itemType", "trashed"])
            .anyOf(getCombinations([libraryIDs, citableTypes, [0]]))
            .filter(
                (item: AnyIDBZoteroItem) =>
                    wanted.has(item.citationKey ?? "") || wanted.has(item.key),
            )
            .toArray();

        // A citationKey match wins over another item whose Zotero key happens
        // to equal the same string.
        candidates.sort(
            (a, b) =>
                Number(wanted.has(b.citationKey ?? "")) -
                Number(wanted.has(a.citationKey ?? "")),
        );

        const found = new Map<string, CSLItem>();
        for (const candidate of candidates) {
            const citekey =
                candidate.citationKey && wanted.has(candidate.citationKey)
                    ? candidate.citationKey
                    : candidate.key;
            if (found.has(citekey)) continue;
            let item = candidate;
            if (!item.csljson) {
                try {
                    item = await this.backfillCslJson(item);
                } catch (e) {
                    this.parentHost.log(
                        "warn",
                        `No citation data for ${citekey}`,
                        "LibraryTemplateService",
                        e,
                    );
                    continue;
                }
            }
            found.set(citekey, {
                ...(item.csljson as CSLItem),
                id: citekey,
            });
        }

        return {
            items: [...found.values()],
            missing: [...wanted].filter((k) => !found.has(k)),
        };
    }

    updateSettings(newSettings: ZotFlowSettings) {
        this.settings = newSettings;
    }

    /**
     * Renders a source note. `snapshot` is what the note records about the
     * data it was rendered from (`item-tree`, `library-version`); it must be
     * taken before the content is read, so a change landing during the
     * render leaves an older mark (a needless re-render later) rather than
     * a newer one on older content (a stale note taken as current). Read
     * here first when the caller has not taken it.
     */
    /* ------------------- ZotFlow Evo: numbered footnotes ------------------- */

    /** Citation key → item (cited by `@key`); built when a key is not found. */
    private citekeys: Map<string, [number, string]> | null = null;
    private citekeysAt = 0;

    private async citekeyIndex(force: boolean): Promise<Map<string, [number, string]>> {
        if (this.citekeys && !(force && Date.now() - this.citekeysAt > 10_000))
            return this.citekeys;
        const map = new Map<string, [number, string]>();
        const libs = await db.libraries.toArray();
        // The personal library first: a key in both is cited from it.
        libs.sort((a, b) => (a.type === "group" ? 1 : 0) - (b.type === "group" ? 1 : 0));
        for (const lib of libs) {
            await db.items
                .where("[libraryID+itemType+trashed]")
                .between([lib.id, "", 0], [lib.id, "\uffff", 0])
                .each((item) => {
                    const t = item.itemType;
                    if (t === "attachment" || t === "note" || t === "annotation")
                        return;
                    const k = item.citationKey;
                    if (k && !map.has(k)) map.set(k, [item.libraryID, item.key]);
                });
        }
        this.citekeys = map;
        this.citekeysAt = Date.now();
        return map;
    }

    /** The item a key cites: its citation key, else its Zotero item key. */
    private async itemForCitekey(
        citekey: string,
    ): Promise<[number, string] | null> {
        let found = (await this.citekeyIndex(false)).get(citekey);
        if (!found) found = (await this.citekeyIndex(true)).get(citekey);
        if (found) return found;
        if (/^[A-Z0-9]{8}$/.test(citekey)) {
            for (const lib of await db.libraries.toArray()) {
                const item = await db.items.get([lib.id, citekey]);
                if (item) return [item.libraryID, item.key];
            }
        }
        return null;
    }

    /**
     * ZotFlow Evo: the citation notes of a note (utils/evo-footnotes.ts), in
     * order, rendered with a note style: a work in full the first time,
     * short after. Each note's text (HTML), or null when one of its keys
     * cites nothing here; `missing`: those keys.
     */
    async evoRenderNotes(
        notes: {
            noteIndex: number;
            items: {
                citekey: string;
                locator: string;
                /** CSL locator label ("page", "chapter", …). */
                label?: string;
                prefix: string;
                /** With its separator (", emphasis added"). */
                suffix?: string;
                suppressAuthor?: boolean;
            }[];
        }[],
        opts: { styleId: string; locale?: string },
    ): Promise<{ notes: (string | null)[]; missing: string[] }> {
        const missing = new Set<string>();
        const ids = new Map<string, string>();
        const csl: CSLItem[] = [];
        for (const note of notes) {
            for (const it of note.items) {
                if (ids.has(it.citekey) || missing.has(it.citekey)) continue;
                const found = await this.itemForCitekey(it.citekey);
                if (!found) {
                    missing.add(it.citekey);
                    continue;
                }
                try {
                    const json = await this.getCslJson(
                        { libraryID: found[0], key: found[1] },
                        "footnote",
                    );
                    const id = `${found[0]}/${found[1]}`;
                    ids.set(it.citekey, id);
                    if (!csl.some((c) => String(c.id) === id)) {
                        // Later notes cite it short: without a Short Title
                        // in Zotero, the main title before its subtitle.
                        const short =
                            !json["title-short"] && typeof json.title === "string"
                                ? mainTitle(json.title)
                                : null;
                        csl.push({ ...json, id, ...(short ? { "title-short": short } : {}) });
                    }
                } catch {
                    missing.add(it.citekey);
                }
            }
        }
        const usable = notes
            .map((n, i) => ({ n, i }))
            .filter(({ n }) => n.items.every((it) => ids.has(it.citekey)));
        const out: (string | null)[] = notes.map(() => null);
        if (usable.length) {
            const rendered = await this.cslRender.renderNotes(
                csl,
                usable.map(({ n }) => ({
                    noteIndex: n.noteIndex,
                    items: n.items.map((it) => ({
                        id: ids.get(it.citekey)!,
                        ...(it.locator ? { locator: it.locator, label: it.label || "page" } : {}),
                        ...(it.prefix ? { prefix: `${it.prefix} ` } : {}),
                        ...(it.suffix ? { suffix: it.suffix } : {}),
                        ...(it.suppressAuthor ? { suppressAuthor: true } : {}),
                    })),
                })),
                { styleId: opts.styleId, locale: opts.locale, format: "html" },
            );
            usable.forEach(({ i }, k) => {
                out[i] = rendered[k] ?? null;
            });
        }
        return { notes: out, missing: [...missing] };
    }

    async renderLibrarySourceNote(
        item: AnyIDBZoteroItem,
        templateContent: string | null,
        originalFrontmatter: Record<string, unknown> = {},
        snapshot?: SourceNoteSnapshot,
        /** ZotFlow Evo: the note as it is (removed annotations and outlines are read from it). */
        existingText: string | null = null,
    ): Promise<string> {
        try {
            const { text } = await this.renderSourceNote(
                item,
                templateContent || DEFAULT_ITEM_TEMPLATE,
                originalFrontmatter,
                snapshot,
                false,
                existingText,
            );
            return text;
        } catch (e) {
            throw ZotFlowError.wrap(
                e,
                ZotFlowErrorCode.PARSE_ERROR,
                "LibraryTemplateService",
                "Template rendering failed",
            );
        }
    }

    /**
     * The source-note render. `strict` (previews) reports frontmatter
     * problems and positions Liquid errors in the whole template; a real
     * render goes on without the template's frontmatter instead.
     */
    private async renderSourceNote(
        item: AnyIDBZoteroItem,
        template: string,
        originalFrontmatter: Record<string, unknown>,
        snapshot: SourceNoteSnapshot | undefined,
        strict: boolean,
        existingText: string | null = null,
    ): Promise<{
        text: string;
        frontmatter: Record<string, unknown>;
        templateFrontmatter: Record<string, unknown>;
        mandatory: Record<string, unknown>;
    }> {
        const marks = snapshot ?? (await takeSourceNoteSnapshot(item.libraryID, item.key));
        const context = await this.prepareItemContext(item);
        // ZotFlow Evo: the list format's parts, only for a template using them.
        if (template.includes("evo.")) {
            context.evo = await this.evoNoteContext(item, context, existingText);
        }
        const { frontmatter, body, bodyLine } = splitFrontmatter(template);

        const templateFrontmatter = await renderTemplateFrontmatter({
            engine: strict ? this.previewEngine : this.engine,
            source: frontmatter,
            scope: context,
            parentHost: this.parentHost,
            strict,
            logContext: "LibraryTemplateService",
        });

        // Merge Frontmatter using the prefix protocol:
        //   `??key` in template => preserve; only written if key absent
        //                          in the existing note's frontmatter
        //   bare `key`          => overwrite (default; refreshed each
        //                          update from the rendered template)
        // The `??` prefix is stripped from the final key.
        // Mandatory fields, always overwritten and written first.
        const mandatory: Record<string, unknown> = {
            "zotflow-locked": true,
            "zotero-key": item.key,
            "library-id": item.libraryID,
            "item-version": item.version,
        };
        // The subtree fingerprint: Zotero does not bump an item's version
        // when a child (attachment, annotation, note) changes.
        if (marks.tree) mandatory["item-tree"] = marks.tree;
        // How far this device had synced the library: a device that is
        // behind leaves the note alone (see LibraryNoteService).
        if (marks.libraryVersion) {
            mandatory["library-version"] = marks.libraryVersion;
        }
        // ZotFlow Evo: a template writing every field (`evo.yaml`) also drops
        // the ones the item no longer has, and those of the old default
        // template; properties of the user's own stay.
        let kept = originalFrontmatter;
        if (template.includes("evo.yaml")) {
            kept = Object.fromEntries(
                Object.entries(originalFrontmatter).filter(
                    ([key]) =>
                        key in templateFrontmatter ||
                        !isManagedProperty(key, ZOTERO_FIELD_SET, CREATOR_ROLES),
                ),
            );
        }
        const finalFrontmatter = withMandatoryFirst(
            mandatory,
            mergeTemplateFrontmatter(kept, templateFrontmatter),
        );

        const frontmatterString =
            await this.parentHost.stringifyYaml(finalFrontmatter);

        let renderedBody = strict
            ? await renderFragment(this.previewEngine, body, context, bodyLine)
            : await this.render(body, context);
        // ZotFlow Evo: the list format's sections are separated by one empty
        // line, whatever the template's tags left (Liquid's `-` trims only
        // spaces here).
        if (context.evo) {
            renderedBody = renderedBody.replace(/\n{3,}/g, "\n\n").replace(/\s*$/, "\n");
        }

        return {
            text: `---\n${frontmatterString}---\n${renderedBody}`,
            frontmatter: finalFrontmatter,
            templateFrontmatter,
            mandatory,
        };
    }

    /**
     * Preview a source note for the template tester, as a new note (no
     * existing frontmatter to merge into). An empty template previews the
     * built-in default, which is what an empty template path renders.
     */
    async previewLibrarySourceNote(
        libraryID: number,
        key: string,
        templateContent: string,
    ): Promise<TemplatePreviewResult> {
        const item = await this.getPreviewItem(libraryID, key);
        return previewResult(async (hints) => {
            let template = templateContent;
            if (!template.trim()) {
                template = DEFAULT_ITEM_TEMPLATE;
                hints.push("The template is empty; this is the built-in default template.");
            }
            const out = await this.renderSourceNote(item, template, {}, undefined, true);
            const hint = mandatoryKeyHint(out.templateFrontmatter, out.mandatory);
            if (hint) hints.push(hint);
            return { output: out.text, frontmatter: out.frontmatter };
        });
    }

    /** The citation scope a preview renders against; the note path is looked up as a real citation would. */
    private async citationPreviewContext(
        input: CitationTemplateInput,
    ): Promise<CitationRenderContext> {
        const item = await this.getPreviewItem(input.item.libraryID, input.item.key);
        const notePath =
            (await this.parentHost.getFileByKey(item.key)) ??
            (await this.notePathService.resolveLibraryNotePath(item));
        const context: CitationRenderContext = {
            item: await this.mapToItemContext(item),
            notePath,
        };
        if (input.annotations?.length) {
            context.annotations = input.annotations.map((a) =>
                this.mapToAnnotationContext(a),
            );
        }
        return context;
    }

    /** The variables a source-note template sees for this item, for the template tester. */
    async describeLibrarySourceNote(
        libraryID: number,
        key: string,
    ): Promise<TemplateVariables> {
        const item = await this.getPreviewItem(libraryID, key);
        return describeTemplateScope(
            { ...(await this.prepareItemContext(item)) },
            this.engine,
        );
    }

    /** The variables a citation template sees, for the template tester. */
    async describeCitationTemplate(
        input: CitationTemplateInput,
    ): Promise<TemplateVariables> {
        const context = await this.citationPreviewContext(input);
        return describeTemplateScope({ ...context }, this.engine);
    }

    private async getPreviewItem(
        libraryID: number,
        key: string,
    ): Promise<AnyIDBZoteroItem> {
        const item = await db.items.get([libraryID, key]);
        if (!item) {
            throw new ZotFlowError(
                ZotFlowErrorCode.RESOURCE_MISSING,
                "LibraryTemplateService",
                `Item not found: ${libraryID}/${key}`,
            );
        }
        return item;
    }

    /** The built-in source-note template, used while no template file is set. */
    getBuiltInTemplate(): string {
        return DEFAULT_ITEM_TEMPLATE;
    }

    /** Render a citation template for an item, with notePath in the context. */
    async renderCitationTemplate(
        input: CitationTemplateInput,
        notePath: string,
        format: CitationTemplateFormat,
    ): Promise<string> {
        const template = this.getDefaultCitationTemplate(format);
        if (!template) return "";

        const item = await db.items.get([input.item.libraryID, input.item.key]);
        if (!item) {
            throw new ZotFlowError(
                ZotFlowErrorCode.RESOURCE_MISSING,
                "LibraryTemplateService",
                `Item not found: ${input.item.libraryID}/${input.item.key}`,
            );
        }

        const context: CitationRenderContext = {
            item: await this.mapToItemContext(item),
            notePath,
        };
        if (input.annotations?.length) {
            context.annotations = input.annotations.map((a) =>
                this.mapToAnnotationContext(a),
            );
        }

        return this.render(template, context);
    }

    /**
     * Preview a citation template for the template tester. An empty template
     * previews the built-in fallback for `format`, which is what an empty
     * setting renders.
     */
    async previewCitationTemplate(
        input: CitationTemplateInput,
        template: string,
        format: CitationTemplateFormat,
    ): Promise<TemplatePreviewResult> {
        const context = await this.citationPreviewContext(input);
        return previewResult(async (hints) => {
            const { source, firstLine, firstCol } = trimmedStart(template);
            if (!source) {
                hints.push("The template is empty; this is the built-in default template.");
                return {
                    output: await renderFragment(
                        this.previewEngine,
                        FALLBACK_CITATION_TEMPLATES[format],
                        context,
                    ),
                };
            }
            return {
                output: await renderFragment(this.previewEngine, source, context, firstLine, firstCol),
            };
        });
    }

    /** Return the current citation template from settings. */
    getDefaultCitationTemplate(format: CitationTemplateFormat): string {
        const saved = this.settings[CITATION_TEMPLATE_SETTINGS[format]].trim();
        return saved || FALLBACK_CITATION_TEMPLATES[format];
    }

    /** The built-in template for `format`, used while its setting is empty. */
    getFallbackCitationTemplate(format: CitationTemplateFormat): string {
        return FALLBACK_CITATION_TEMPLATES[format];
    }

    /**
     * ZotFlow Evo: the list-format note's parts (utils/evo-source-note.ts):
     * its properties, a line with links, "# Annotations" with the outline
     * and the removed ones, and the data block. The outline of a PDF is read
     * on the main thread from the file on this device; one read before (the
     * note's data block, same md5) is used again, and kept while the file
     * is not here.
     */
    private async evoNoteContext(
        item: AnyIDBZoteroItem,
        ctx: ItemRenderContext,
        existingText: string | null,
    ): Promise<EvoNoteContext> {
        const previous = parseNoteData(existingText);
        const attachments: { key: string; title: string; contentType: string; annotations: AnnotationTemplateContext[] }[] =
            ctx.item.attachments.map((a) => ({
                key: a.key,
                title: a.filename || a.title || "File",
                contentType: a.contentType ?? "",
                annotations: a.annotations,
            }));
        if (item.itemType === "attachment") {
            const data = item.raw?.data as { filename?: string; contentType?: string } | undefined;
            attachments.push({
                key: item.key,
                title: data?.filename || item.title || "File",
                contentType: data?.contentType ?? "",
                annotations: ctx.item.annotations,
            });
        }
        const current: NoteAnnotation[] = [];
        const markdown = new Map<string, { text: string; comment: string }>();
        for (const att of attachments) {
            for (const a of att.annotations) {
                current.push({
                    key: a.key,
                    attachment: att.key,
                    type: a.type,
                    color: a.color ?? "",
                    pageLabel: a.pageLabel ?? "",
                    sortIndex: a.raw.sortIndex ?? "",
                    position: a.raw.position,
                    text: a.raw.text ?? "",
                    comment: a.raw.comment ?? "",
                    tags: a.tags.map((t) => t.tag),
                    dateAdded: a.dateAdded ?? "",
                    dateModified: a.dateModified ?? "",
                });
                markdown.set(a.key, { text: a.text ?? "", comment: a.comment ?? "" });
            }
        }
        const merged = mergeRemoved(previous.annotations, current, localDay());
        for (const a of merged) {
            if (markdown.has(a.key)) continue;
            markdown.set(a.key, {
                text: this.convertService.annoHtml2md(a.text),
                comment: this.convertService.annoHtml2md(a.comment),
            });
        }

        // The outline of each PDF that has annotations here.
        const rows = await db.items.bulkGet(
            attachments.map((a): [number, string] => [item.libraryID, a.key]),
        );
        const files: RenderFile[] = [];
        const outlines: NoteOutline[] = [];
        for (const [i, att] of attachments.entries()) {
            const has = merged.some((a) => a.attachment === att.key);
            let headings: OutlineHeading[] | null = null;
            if (has && att.contentType === "application/pdf") {
                const md5 = (rows[i]?.raw?.data as { md5?: string } | undefined)?.md5 ?? "";
                const before = previous.outlines.find((o) => o.attachment === att.key);
                if (before && before.md5 === md5) {
                    headings = before.headings;
                    outlines.push(before);
                } else {
                    const read = await this.parentHost
                        .evoPdfOutline(item.libraryID, att.key, md5 || undefined)
                        .catch(() => ({ state: "not-here" as const }));
                    if (read.state === "ok") {
                        headings = read.headings;
                        outlines.push({ attachment: att.key, md5, headings });
                    } else if (read.state === "none") {
                        outlines.push({ attachment: att.key, md5, headings: null });
                    } else if (before) {
                        headings = before.headings;
                        outlines.push(before);
                    }
                }
            }
            files.push({ key: att.key, title: att.title, headings });
        }

        const imageFolder = this.settings.autoImportAnnotationImages
            ? this.settings.annotationImageFolder.replace(/\/$/, "")
            : null;
        const annotations = renderAnnotations(files, merged, {
            tagNames: this.settings.evoAnnotationTagNames ?? {},
            imageFolder,
            markdown,
            callouts: normalizeListCallouts(
                this.settings.evoListCallouts,
                this.settings.evoAnnotationTagNames ?? {},
            ),
        });

        // The file a double click opens, for the "pdf" link.
        const kindOf = (r: AnyIDBZoteroItem) => {
            const d = r.raw?.data as { contentType?: string; linkMode?: string } | undefined;
            return attachmentKind({ contentType: d?.contentType, linkMode: d?.linkMode });
        };
        const present = rows.filter((r): r is AnyIDBZoteroItem => !!r);
        const target =
            item.itemType === "attachment"
                ? item
                : (choosePrimaryAttachment(present, kindOf).primary ??
                  choosePrimaryAttachment(present, kindOf).choices[0] ??
                  null);
        const pdfLink = target
            ? `obsidian://zotflow?type=open-attachment&libraryID=${item.libraryID}&key=${target.key}`
            : "";
        const zoteroLink = zoteroSelectItemUri(ctx.__zfZoteroLibPrefix, item.key);
        const properties = noteProperties({
            data: (item.raw?.data ?? {}) as unknown as Record<string, unknown>,
            itemType: item.itemType,
            year: ctx.item.year,
            // "My Library/Media theory/Kittler" → "Media theory / Kittler"
            // (the library alone, an item in no collection, is left out).
            collections: ctx.item.itemPaths
                .map((path) => path.split("/").slice(1).filter(Boolean).join(" / "))
                .filter(Boolean),
            annotationCount: current.length,
            pdfLink,
            zoteroLink,
        });
        const who = [ctx.item.creatorSummary, ctx.item.year ? `(${ctx.item.year})` : ""]
            .filter(Boolean)
            .join(" ");
        const header = [
            who,
            pdfLink ? `[PDF](${pdfLink})` : "",
            `[Zotero](${zoteroLink})`,
        ]
            .filter(Boolean)
            .join(" · ");
        return {
            yaml: propertiesYaml(properties),
            header,
            annotations,
            data: serializeNoteData({ outlines, annotations: merged }),
        };
    }

    private async prepareItemContext(
        item: AnyIDBZoteroItem,
    ): Promise<ItemRenderContext> {
        const itemContext = await this.mapToItemContext(item);

        // Build a Set of `${type}:${key}` for regions that must NOT be wrapped
        // as editable.  Currently: annotations flagged readOnly (external, or
        // not authored by the current user).  Built once per render so the
        // wrap_editable filter is O(1) per call.
        const readOnlyKeys = new Set<string>();
        for (const a of itemContext.annotations) {
            if (a.readOnly) readOnlyKeys.add(`ANNO:${a.key}`);
        }
        for (const a of itemContext.attachmentAnnotations) {
            if (a.readOnly) readOnlyKeys.add(`ANNO:${a.key}`);
        }

        // Determine the Zotero URI library path prefix: "library" for the
        // personal library, "groups/<id>" for group libraries.
        let zoteroLibPrefix = zoteroLibraryPrefix(false, item.libraryID);
        try {
            const lib = await db.libraries.get(item.libraryID);
            zoteroLibPrefix = zoteroLibraryPrefix(
                lib?.type === "group",
                item.libraryID,
            );
        } catch {
            // Default to personal-library prefix on lookup failure.
        }

        return {
            item: itemContext,
            settings: {
                ...this.settings,
                annotationImageFolder:
                    this.settings.annotationImageFolder.replace(/\/$/, ""),
            },
            __zfReadOnlyKeys: readOnlyKeys,
            __zfZoteroLibPrefix: zoteroLibPrefix,
        };
    }

    private async mapToItemContext(
        item: AnyIDBZoteroItem,
    ): Promise<ItemTemplateContext> {
        const raw = item.raw || {};
        const data = raw.data || {};

        const children = await db.items
            .where(["libraryID", "parentItem", "itemType", "trashed"])
            .anyOf(
                getCombinations([
                    [item.libraryID],
                    [item.key],
                    ["note", "annotation", "attachment"],
                    [0],
                ]),
            )
            .toArray();

        const notes = await Promise.all(
            children
                .filter((c) => c.itemType === "note")
                .map((note) => this.mapToNoteContext(note)),
        );

        const attachments = await Promise.all(
            children
                .filter((c) => c.itemType === "attachment")
                .map((att) => this.mapToAttachmentContext(att)),
        );

        const annotations = (
            await getAnnotationJson(item, this.settings.zoteroapikey)
        ).map((a) => this.mapToAnnotationContext(a, item.key));

        const attachmentAnnotations = attachments.flatMap(
            (att) => att.annotations,
        );

        const itemPaths = await this.dbHelper
            .getItemPaths([
                {
                    libraryID: item.libraryID,
                    key: item.key,
                    collections: item.collections,
                },
            ])
            .then((paths) => paths[`${item.libraryID}:${item.key}`] || []);

        const relatedItems = await this.mapToRelatedItems(data);

        return {
            ...buildItemMetadata(item),
            key: item.key,
            version: item.version,
            libraryID: item.libraryID,
            parentItem: item.parentItem || "",
            itemPaths: itemPaths,
            notes,
            annotations,
            attachmentAnnotations,
            attachments,
            relatedItems,
            itemType: item.itemType,
            dateAdded: item.dateAdded,
            dateModified: item.dateModified,
            tags: data.tags || [],
            csljson: item.csljson,
        };
    }

    private async mapToNoteContext(
        item: IDBZoteroItem<NoteData>,
    ): Promise<NoteTemplateContext> {
        const data = item.raw.data || {};
        return {
            key: item.key,
            libraryID: item.libraryID,
            parentItem: item.parentItem || "",
            title: item.title || "",
            note: data.note || "",
            tags: data.tags || [],
            dateAdded: item.dateAdded,
            dateModified: item.dateModified,
        };
    }

    private mapToAnnotationContext(
        annotation: AnnotationJSON,
        parentItem?: string,
    ): AnnotationTemplateContext {
        return {
            key: annotation.id,
            libraryID: annotation.libraryID!,
            // Citation-template inputs carry the attachment key on the
            // AnnotationJSON itself (restored by the payload builders).
            parentItem: parentItem ?? annotation.parentItem,
            type: annotation.type,
            authorName: annotation.authorName,
            text: this.convertService.annoHtml2md(annotation.text || ""),
            comment: this.convertService.annoHtml2md(annotation.comment || ""),
            color: annotation.color,
            pageLabel: annotation.pageLabel,
            tags: annotation.tags?.map((t) => ({ tag: t.name })) || [],
            dateAdded: annotation.dateAdded,
            dateModified: annotation.dateModified,
            isExternal: annotation.isExternal === true,
            readOnly: annotation.readOnly === true,

            raw: annotation,
        };
    }

    private parseRelationUri(
        uri: string,
    ): { libraryID: number; key: string } | null {
        const m = ZOTERO_URI_RE.exec(uri.trim());
        if (!m) return null;
        return { libraryID: Number(m[1]), key: m[2]! };
    }

    private async mapToRelatedItems(
        data: { relations?: { [k: string]: string | string[] } },
    ): Promise<RelatedItemTemplateContext[]> {
        const rels = data?.relations;
        if (!rels) return [];

        const dc = rels["dc:relation"];
        if (!dc) return [];
        const uris = Array.isArray(dc) ? dc : [dc];

        const parsed: { libraryID: number; key: string }[] = [];
        for (const uri of uris) {
            const p = this.parseRelationUri(uri);
            if (p) parsed.push(p);
        }
        if (parsed.length === 0) return [];

        const fetched = await db.items.bulkGet(
            parsed.map((p) => [p.libraryID, p.key]),
        );

        const out: RelatedItemTemplateContext[] = [];
        for (let i = 0; i < parsed.length; i++) {
            const { libraryID, key } = parsed[i]!;
            const hit = fetched[i];
            if (!hit) {
                out.push({ key, libraryID, resolved: false });
                continue;
            }
            let notePath: string | undefined;
            try {
                notePath =
                    (await this.parentHost.getFileByKey(key)) ??
                    (await this.notePathService.resolveLibraryNotePath(hit));
            } catch {
                notePath = undefined;
            }
            out.push({
                key,
                libraryID,
                resolved: true,
                title: hit.title || "",
                itemType: hit.itemType,
                citationKey: hit.citationKey || "",
                notePath,
            });
        }
        return out;
    }

    private async mapToAttachmentContext(
        item: IDBZoteroItem<AttachmentData>,
    ): Promise<AttachmentTemplateContext> {
        const annotations = (
            await getAnnotationJson(item, this.settings.zoteroapikey)
        ).map((a) => this.mapToAnnotationContext(a, item.key));

        const data = item.raw.data || {};
        return {
            key: item.key,
            libraryID: item.libraryID,
            parentItem: item.parentItem || "",
            filename: data.filename || data.title || "",
            contentType: data.contentType || "",
            tags: data.tags || [],
            dateAdded: item.dateAdded,
            dateModified: item.dateModified,

            annotations,
        };
    }
}

/** What a source note records about the data it was rendered from. */
export interface SourceNoteSnapshot {
    /** The item's subtree fingerprint (`item-tree`); none for a child. */
    tree: string | undefined;
    /** This device's sync cursor for the library (`library-version`); 0 if never synced. */
    libraryVersion: number;
}

/** Reads the marks a source note records (see `renderLibrarySourceNote`). */
export async function takeSourceNoteSnapshot(libraryID: number, key: string): Promise<SourceNoteSnapshot> {
    return {
        tree: await itemTreeFingerprint(libraryID, key),
        libraryVersion: (await db.libraries.get(libraryID))?.itemVersion ?? 0,
    };
}
