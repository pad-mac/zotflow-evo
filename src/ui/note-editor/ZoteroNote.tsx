import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import { workerBridge } from "bridge";
import { services } from "services/services";
import { Icon, useLibraryChanges } from "ui/evo-library/parts";
import { ZoteroNoteEditor } from "./zotero-note-editor";

import type { App } from "obsidian";
import type { EditedNote } from "./zotero-note-editor";

/** What the header says about a note. */
export interface ZoteroNoteMeta {
    /** The collections it is in (a standalone note). */
    collections: { key: string; name: string }[];
    /** When it was added to Zotero (ISO). */
    dateAdded: string;
    /** The item a child note belongs to. */
    parent: { key: string; title: string } | null;
}

export interface ZoteroNoteProps {
    app: App;
    libraryID: number;
    noteKey: string;
    /** Null while it loads. */
    meta: ZoteroNoteMeta | null;
    /** In the library's item pane, or a tab of its own. */
    variant: "pane" | "tab";
    onNote?: (note: EditedNote) => void;
    onShowInCollection?: (collectionKey: string) => void;
    onShowParent?: (parentKey: string) => void;
    /** In the item pane: open the note in a tab of its own. */
    onOpenInTab?: () => void;
}

/** The header's facts about a note, kept up to date (null while loading or gone). */
export function useNoteMeta(
    libraryID: number,
    noteKey: string,
): ZoteroNoteMeta | null {
    const [meta, setMeta] = useState<ZoteroNoteMeta | null>(null);
    const run = useRef(0);
    const load = useCallback(() => {
        const id = ++run.current;
        workerBridge.evoLibrary
            .itemDetails(libraryID, noteKey)
            .then((d) => {
                if (id !== run.current) return;
                setMeta(
                    d
                        ? {
                              collections: d.collections,
                              dateAdded: d.dateAdded,
                              parent: d.parent,
                          }
                        : null,
                );
            })
            .catch((e: unknown) =>
                services.logService.error(
                    "Failed to read the note",
                    "ZoteroNote",
                    e,
                ),
            );
    }, [libraryID, noteKey]);
    useEffect(load, [load]);
    useLibraryChanges(load);
    return meta;
}

/** "5 Dec 2026" in the user's locale, and the full date and time. */
export function createdLabels(iso: string): { short: string; full: string } {
    const date = iso ? new Date(iso) : null;
    if (!date || Number.isNaN(date.getTime())) return { short: "", full: "" };
    return {
        short: date.toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            year: "numeric",
        }),
        full: date.toLocaleString(undefined, {
            dateStyle: "long",
            timeStyle: "short",
        }),
    };
}

/** Activates on Enter or Space, like a button. */
function onKeyActivate(run: () => void) {
    return (e: React.KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            run();
        }
    };
}

/**
 * A Zotero note: a small header (where it is kept — its collections, or the
 * item it belongs to — and when it was created), then the note in a
 * live-preview editor whose first line is its title (`ZoteroNoteEditor`).
 */
export function ZoteroNote({
    app,
    libraryID,
    noteKey,
    meta,
    variant,
    onNote,
    onShowInCollection,
    onShowParent,
    onOpenInTab,
}: ZoteroNoteProps) {
    const hostRef = useRef<HTMLDivElement>(null);
    const onNoteRef = useRef(onNote);
    onNoteRef.current = onNote;
    const [missing, setMissing] = useState(false);

    useEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        setMissing(false);
        const editor = new ZoteroNoteEditor(app, host, libraryID, noteKey, {
            onNote: (note) => onNoteRef.current?.(note),
            onMissing: () => setMissing(true),
        });
        void editor.open();
        return () => editor.destroy();
    }, [app, libraryID, noteKey]);

    const created = createdLabels(meta?.dateAdded ?? "");
    const parent = meta?.parent ?? null;
    return (
        <div className={`zotflow-note is-${variant}`}>
            <div className="zotflow-note-meta">
                <div className="zotflow-note-meta-row">
                    <div className="zotflow-note-where">
                        {parent ? (
                            <span
                                className="zotflow-note-chip is-link"
                                role="button"
                                tabIndex={0}
                                title={`Belongs to “${parent.title}”`}
                                onClick={() => onShowParent?.(parent.key)}
                                onKeyDown={onKeyActivate(() =>
                                    onShowParent?.(parent.key),
                                )}
                            >
                                <Icon name="file-text" />
                                <span className="zotflow-note-chip-text">
                                    {parent.title}
                                </span>
                            </span>
                        ) : meta && meta.collections.length > 0 ? (
                            <>
                                <Icon
                                    name="library"
                                    className="zotflow-note-where-icon"
                                />
                                {meta.collections.map((c) => (
                                    <span
                                        key={c.key}
                                        className={
                                            "zotflow-note-chip" +
                                            (onShowInCollection
                                                ? " is-link"
                                                : "")
                                        }
                                        role={
                                            onShowInCollection
                                                ? "button"
                                                : undefined
                                        }
                                        tabIndex={
                                            onShowInCollection ? 0 : undefined
                                        }
                                        title={`Show in “${c.name}”`}
                                        onClick={() =>
                                            onShowInCollection?.(c.key)
                                        }
                                        onKeyDown={onKeyActivate(() =>
                                            onShowInCollection?.(c.key),
                                        )}
                                    >
                                        <span className="zotflow-note-chip-text">
                                            {c.name}
                                        </span>
                                    </span>
                                ))}
                            </>
                        ) : (
                            meta && (
                                <span className="zotflow-note-chip is-none">
                                    <Icon
                                        name="library"
                                        className="zotflow-note-where-icon"
                                    />
                                    <span className="zotflow-note-chip-text">
                                        Unfiled
                                    </span>
                                </span>
                            )
                        )}
                    </div>
                    {created.short && (
                        <span
                            className="zotflow-note-date"
                            title={`Created ${created.full}`}
                        >
                            <Icon name="calendar" />
                            <span>{created.short}</span>
                        </span>
                    )}
                    {onOpenInTab && (
                        <span
                            className="zotflow-evo-tool zotflow-note-open"
                            role="button"
                            tabIndex={0}
                            title="Open in a tab"
                            onClick={onOpenInTab}
                            onKeyDown={onKeyActivate(onOpenInTab)}
                        >
                            <Icon name="external-link" />
                        </span>
                    )}
                </div>
            </div>
            <div className="zotflow-note-body" ref={hostRef} />
            {missing && (
                <div className="zotflow-note-missing">
                    This note is no longer in the library.
                </div>
            )}
        </div>
    );
}
