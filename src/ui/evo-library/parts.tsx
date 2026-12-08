/**
 * ZotFlow Evo (fork): small pieces the library browser, the collection tabs
 * and the annotation browser share — an icon, a comment rendered as
 * markdown, an annotation card (as in the reader's note strip), a hook that
 * follows changes to the library. See FORK.md.
 */
import { Component, MarkdownRenderer, getIconIds, setIcon } from "obsidian";
import React, {
    forwardRef,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "react";

import { services } from "services/services";
import { setAnnotationDrag } from "ui/evo-library/actions";
import { colorName, titleRuns } from "utils/evo-library-model";
import { cssString } from "utils/evo-annotation-author";
import { localPrefsChanged, stripHighlightAuthors } from "utils/evo-local-prefs";

import type { DraggedAnnotation } from "ui/evo-library/actions";
import type { InputHTMLAttributes } from "react";

/** The icon of "the annotations of this collection" (Lucide; `ANNOTATIONS_ICON_FALLBACK` where missing). */
export const ANNOTATIONS_ICON = "message-square-quote";
export const ANNOTATIONS_ICON_FALLBACK = "quote";

/** `name` if this Obsidian has that icon, else `fallback` (for menus and tabs). */
export function iconOr(name: string, fallback: string): string {
    try {
        const ids = getIconIds();
        return ids.includes(name) || ids.includes("lucide-" + name)
            ? name
            : fallback;
    } catch {
        return fallback;
    }
}

/**
 * An Obsidian (Lucide) icon. `fallback` is drawn when this Obsidian does
 * not have `name` (icons come and go between Lucide versions).
 */
export function Icon({
    name,
    fallback,
    className,
}: {
    name: string;
    fallback?: string;
    className?: string;
}) {
    const ref = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.empty();
        setIcon(el, name);
        if (!el.firstElementChild && fallback) setIcon(el, fallback);
    }, [name, fallback]);
    return (
        <span
            ref={ref}
            className={"zotflow-evo-icon" + (className ? " " + className : "")}
            aria-hidden="true"
        />
    );
}

/**
 * A title as Zotero stores it: `<i>…</i>` drawn in italics, any other
 * markup left out (titleRuns()).
 */
export function Title({ text }: { text: string }) {
    const runs = titleRuns(text);
    return (
        <>
            {runs.map((run, i) =>
                run.italic ? (
                    <i key={i}>{run.text}</i>
                ) : (
                    <React.Fragment key={i}>{run.text}</React.Fragment>
                ),
            )}
        </>
    );
}

/**
 * A comment as Obsidian renders markdown. Rendered once it comes near the
 * screen: lists can hold thousands of them.
 */
export function Markdown({ text }: { text: string }) {
    const ref = useRef<HTMLDivElement>(null);
    const [seen, setSeen] = useState(false);

    useEffect(() => {
        if (seen) return undefined;
        const el = ref.current;
        if (!el) return undefined;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting)) setSeen(true);
            },
            { rootMargin: "600px 0px" },
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [seen]);

    useEffect(() => {
        const el = ref.current;
        if (!seen || !el) return undefined;
        const component = new Component();
        component.load();
        el.empty();
        void MarkdownRenderer.render(services.app, text, el, "", component);
        return () => component.unload();
    }, [seen, text]);

    return (
        <div ref={ref} className="zotflow-evo-md markdown-rendered">
            {seen ? null : text}
        </div>
    );
}

/** An annotation as the cards show it. */
export interface CardAnnotation extends DraggedAnnotation {
    /** The top-level item. */
    itemKey: string;
    /** In a group library, who made it; "" or missing elsewhere. */
    author?: string;
}

/**
 * Whether names go after highlights too ("Authors after highlights", kept
 * for this vault on this device); follows the setting while shown.
 */
export function useHighlightAuthors(): boolean {
    const [on, setOn] = useState(() => stripHighlightAuthors(services.app));
    useEffect(
        () =>
            localPrefsChanged.subscribe(() =>
                setOn(stripHighlightAuthors(services.app)),
            ),
        [],
    );
    return on;
}

/**
 * One annotation, drawn as in the reader's note strip: the page number in
 * front, what was marked with one bar in its colour, the comment with two.
 * A click opens the document there; a row dragged into a note drops the
 * highlight (or the comment) as from the reader. With Alt held, a press
 * selects text instead of dragging.
 */
export function AnnotationCard({
    annotation,
    reference,
    onOpen,
}: {
    annotation: CardAnnotation;
    /** After the text: which item it is from, where the heading does not say. */
    reference?: string;
    onOpen: (annotation: CardAnnotation) => void;
}) {
    const text = (annotation.text ?? "").trim();
    const comment = (annotation.comment ?? "").trim();
    // In a group library: who made it, after the comment; after what was
    // marked only with the setting and no comment (one name per annotation).
    const author = (annotation.author ?? "").trim();
    const highlightAuthors = useHighlightAuthors();
    const page = annotation.pageLabel ? (
        <span className="zotflow-evo-card-page">{annotation.pageLabel}</span>
    ) : null;

    function handleClick(event: React.MouseEvent) {
        const selection = event.currentTarget.ownerDocument.getSelection();
        if (
            selection &&
            !selection.isCollapsed &&
            event.currentTarget.contains(selection.anchorNode)
        )
            return;
        onOpen(annotation);
    }

    function handlePointerDown(event: React.PointerEvent) {
        if (!event.altKey || event.button !== 0) return;
        const row = (event.target as HTMLElement).closest<HTMLElement>(
            ".zotflow-evo-card-row",
        );
        if (!row) return;
        row.draggable = false;
        // The card's own document: the view may be in a pop-out window.
        const doc = row.ownerDocument;
        const restore = () => {
            doc.removeEventListener("pointerup", restore, true);
            row.draggable = true;
        };
        doc.addEventListener("pointerup", restore, true);
    }

    function drag(event: React.DragEvent, source: "highlight" | "comment") {
        event.stopPropagation();
        setAnnotationDrag(
            event.dataTransfer,
            annotation,
            annotation.itemKey,
            source,
        );
    }

    return (
        <div
            className="zotflow-evo-card"
            style={
                {
                    "--zotflow-evo-color": annotation.color || "#ffd400",
                } as React.CSSProperties
            }
            onClick={handleClick}
            onPointerDownCapture={handlePointerDown}
            data-annotation-id={annotation.id}
        >
            {/* As in the reader's strip: one bar in the annotation's colour
                along what was marked and its comment, the comment in a grey
                bubble after it. */}
            <div
                className={
                    "zotflow-evo-card-body" +
                    (comment ? " has-comment" : "") +
                    (comment && !text ? " is-comment-only" : "")
                }
            >
                <span className="zotflow-evo-card-bar" aria-hidden="true" />
                {text && (
                    <div
                        className="zotflow-evo-card-row is-highlight"
                        draggable
                        onDragStart={(e) => drag(e, "highlight")}
                    >
                        <div className="zotflow-evo-card-text">
                            {page}
                            {text}
                            {author && highlightAuthors && !comment && (
                                <span
                                    className="zotflow-evo-card-author"
                                    aria-hidden="true"
                                >
                                    {author}
                                </span>
                            )}
                        </div>
                    </div>
                )}
                {comment && (
                    <div
                        className="zotflow-evo-card-row is-comment"
                        draggable
                        onDragStart={(e) => drag(e, "comment")}
                    >
                        <div
                            className={
                                "zotflow-evo-card-text" +
                                (author ? " has-author" : "")
                            }
                            // After the comment's last line, as
                            // pseudo-content: selecting, copying and
                            // dragging the comment leave it out.
                            style={
                                author
                                    ? ({
                                          "--zotflow-evo-author":
                                              cssString(author),
                                      } as React.CSSProperties)
                                    : undefined
                            }
                        >
                            {!text && page}
                            <Markdown text={comment} />
                        </div>
                    </div>
                )}
            </div>
            {reference && (
                <div className="zotflow-evo-card-ref">{reference}</div>
            )}
        </div>
    );
}

/**
 * Call `refresh` after the library changed (a sync, an edit, an annotation
 * saved), at most every `delay` ms.
 */
export function useLibraryChanges(refresh: () => void, delay = 400) {
    const latest = useRef(refresh);
    latest.current = refresh;
    useEffect(() => {
        let timer: number | null = null;
        const schedule = () => {
            if (timer !== null) window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                timer = null;
                latest.current();
            }, delay);
        };
        const hub = services.eventHub;
        const offs = [
            hub.treeChanged.subscribe(schedule),
            hub.syncFinished.subscribe(schedule),
            hub.annotationChanged.subscribe(schedule),
            hub.itemRead.subscribe(schedule),
        ];
        return () => {
            if (timer !== null) window.clearTimeout(timer);
            offs.forEach((off) => off());
        };
    }, [delay]);
}

/**
 * The colours in use, as dots: a click shows only that colour (several
 * can be picked), a second click shows it no more. `current` holds the
 * colours picked (lower-case hex).
 */
export function ColorSwatches({
    palette,
    current,
    onToggle,
    onClear,
}: {
    palette: readonly string[];
    current: ReadonlySet<string>;
    onToggle: (hex: string) => void;
    onClear?: () => void;
}) {
    if (palette.length < 2 && current.size === 0) return null;
    const active = palette.filter((hex) => current.has(hex));
    return (
        <span
            className="zotflow-evo-swatches"
            role="group"
            aria-label="Show only these colours"
            onDoubleClick={onClear}
        >
            {palette.map((hex) => (
                <span
                    key={hex}
                    className={
                        "zotflow-evo-dot" +
                        (current.has(hex) ? " is-current" : "") +
                        (active.length && !current.has(hex) ? " is-dimmed" : "")
                    }
                    style={
                        { "--zotflow-evo-color": hex } as React.CSSProperties
                    }
                    title={
                        current.has(hex)
                            ? `Show ${colorName(hex)} no more`
                            : `Only ${colorName(hex)}`
                    }
                    aria-pressed={current.has(hex)}
                    onClick={() => onToggle(hex)}
                />
            ))}
        </span>
    );
}

/** The colours picked in a `ColorSwatches`, and a toggle. */
export function useColorFilter() {
    const [colors, setColors] = useState<Set<string>>(() => new Set());
    const toggle = (hex: string) =>
        setColors((current) => {
            const next = new Set(current);
            if (!next.delete(hex)) next.add(hex);
            return next;
        });
    const clear = () => setColors(new Set());
    return { colors, toggle, clear };
}

type FilterInputProps = Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "value" | "onChange" | "type"
> & {
    value: string;
    onChange: (value: string) => void;
    /** Added to the box round the field (its size in the toolbar). */
    boxClassName?: string;
};

/**
 * A filter or search field with an × that empties it while it holds text
 * (Obsidian's own clear button, as in its search fields). The × keeps the
 * focus in the field.
 */
export const FilterInput = forwardRef<HTMLInputElement, FilterInputProps>(
    function FilterInput(
        { value, onChange, boxClassName, className, ...rest },
        ref,
    ) {
        const ownRef = useRef<HTMLInputElement | null>(null);
        const setRef = (el: HTMLInputElement | null) => {
            ownRef.current = el;
            if (typeof ref === "function") ref(el);
            else if (ref) ref.current = el;
        };
        return (
            <div
                className={
                    "zotflow-evo-filter-box" +
                    (value ? " has-value" : "") +
                    (boxClassName ? " " + boxClassName : "")
                }
            >
                <input
                    {...rest}
                    ref={setRef}
                    className={
                        "zotflow-evo-filter" + (className ? " " + className : "")
                    }
                    type="search"
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                />
                {value && (
                    // A div, as Obsidian's own (a button would take on its
                    // button look).
                    <div
                        role="button"
                        className="search-input-clear-button zotflow-evo-filter-clear"
                        aria-label="Clear"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                            onChange("");
                            ownRef.current?.focus();
                        }}
                    />
                )}
            </div>
        );
    },
);
