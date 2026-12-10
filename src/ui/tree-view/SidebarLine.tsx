/**
 * ZotFlow Evo (fork, beta.42): one line of the sidebar's library tree — a
 * library, collection or place row, an item's card, a quiet note, the rule
 * under the pinned collections. Heights are fixed (`lineHeight()` in
 * `utils/evo-sidebar-model.ts`); the styles are `.zotflow-evo-sb-*`. See
 * FORK.md.
 */
import React from "react";

import { Icon } from "ui/evo-library/parts";
import { itemTypeLabel } from "types/zotero-item-type-labels";
import { plainTitle, titleRuns } from "utils/evo-library-model";
import { splitHighlight } from "utils/search-query";
import { startCardDrag } from "./sidebar-actions";

import type { EvoItemRow } from "utils/evo-library-model";
import type { GuidePiece, SidebarLine } from "utils/evo-sidebar-model";

/** What a standalone file is called on its card (instead of "Attachment"). */
const FILE_KINDS: Record<string, string> = {
    pdf: "PDF",
    epub: "EPUB",
    snapshot: "Snapshot",
    image: "Image",
};

/** The type shown on a card: Zotero's name for it, a file's kind. */
export function cardType(row: EvoItemRow): string {
    if (row.itemType === "attachment" && row.attachment)
        return FILE_KINDS[row.attachment] ?? itemTypeLabel(row.itemType);
    return itemTypeLabel(row.itemType);
}

/** Text with the searched words marked. */
function Marked({ text, tokens }: { text: string; tokens: string[] }) {
    if (!tokens.length) return <>{text}</>;
    return (
        <>
            {splitHighlight(text, tokens).map((seg, i) =>
                seg.match ? (
                    <span key={i} className="search-result-file-matched-text">
                        {seg.text}
                    </span>
                ) : (
                    <React.Fragment key={i}>{seg.text}</React.Fragment>
                ),
            )}
        </>
    );
}

/** A title with its italics (`<i>`), the searched words marked. */
function CardTitle({ text, tokens }: { text: string; tokens: string[] }) {
    return (
        <>
            {titleRuns(text).map((run, i) =>
                run.italic ? (
                    <i key={i}>
                        <Marked text={run.text} tokens={tokens} />
                    </i>
                ) : (
                    <Marked key={i} text={run.text} tokens={tokens} />
                ),
            )}
        </>
    );
}

function Guides({ guides }: { guides: GuidePiece[] }) {
    return (
        <>
            {guides.map((g) => (
                <span
                    key={g.level}
                    className={
                        "zotflow-evo-sb-guide" +
                        (g.start ? " is-start" : "") +
                        (g.end ? " is-end" : "")
                    }
                    style={
                        {
                            "--zotflow-evo-level": g.level,
                        } as React.CSSProperties
                    }
                />
            ))}
        </>
    );
}

const PLACE_ICONS: Record<string, { name: string; fallback?: string }> = {
    trash: { name: "trash-2" },
    recent: { name: "history", fallback: "clock" },
    unfiled: { name: "inbox" },
};

export interface SidebarLineProps {
    line: SidebarLine;
    indent: boolean;
    selected: boolean;
    /** The search's words, marked in titles and creators. */
    tokens: string[];
    /** A library the last sync could not finish: why. */
    syncFailed?: string;
    onSelect: () => void;
    onToggle: () => void;
    onOpen: () => void;
    onMenu: (event: React.MouseEvent) => void;
    onMiddle: (event: React.MouseEvent) => void;
}

export function SidebarLineView({
    line,
    indent,
    selected,
    tokens,
    syncFailed,
    onSelect,
    onToggle,
    onOpen,
    onMenu,
    onMiddle,
}: SidebarLineProps) {
    const depth = {
        "--zotflow-evo-depth": indent ? line.depth : 0,
    } as React.CSSProperties;

    if (line.kind === "divider") {
        return <div className="zotflow-evo-sb-divider" role="separator" />;
    }
    if (line.kind === "note") {
        return (
            <div className="zotflow-evo-sb-note" style={depth}>
                <Guides guides={line.guides} />
                <span className="zotflow-evo-sb-toggle" />
                <span className="zotflow-evo-sb-note-text">{line.text}</span>
            </div>
        );
    }
    if (line.kind === "card") {
        const { row } = line;
        const title = plainTitle(row.title) || "Untitled";
        return (
            <div
                className={
                    "zotflow-evo-sb-card" +
                    (line.collections?.length ? " has-collections" : "") +
                    (selected ? " is-selected" : "")
                }
                style={depth}
                role="treeitem"
                aria-selected={selected}
                title={title}
                draggable={row.itemType !== "note"}
                onDragStart={(e) => startCardDrag(e.nativeEvent, row)}
                onClick={onSelect}
                onDoubleClick={onOpen}
                onContextMenu={(e) => {
                    e.preventDefault();
                    onSelect();
                    onMenu(e);
                }}
            >
                <Guides guides={line.guides} />
                <span className="zotflow-evo-sb-toggle" />
                <div className="zotflow-evo-sb-card-body">
                    <div className="zotflow-evo-sb-card-title">
                        <CardTitle
                            text={row.title || "Untitled"}
                            tokens={tokens}
                        />
                    </div>
                    <div className="zotflow-evo-sb-card-meta">
                        {row.creator && (
                            <span className="zotflow-evo-sb-creator">
                                <Marked text={row.creator} tokens={tokens} />
                            </span>
                        )}
                        {row.year && (
                            <span className="zotflow-evo-sb-year">
                                {row.year}
                            </span>
                        )}
                        <span className="zotflow-evo-sb-type">
                            {cardType(row)}
                        </span>
                    </div>
                    {!!line.collections?.length && (
                        <div className="zotflow-evo-sb-card-colls">
                            {line.collections.map((name, i) => (
                                <span key={i} className="zotflow-evo-sb-chip">
                                    {name}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        );
    }

    const icon = line.place ? PLACE_ICONS[line.place] : undefined;
    return (
        <div
            className={
                "zotflow-evo-sb-row is-" +
                line.kind +
                (line.place ? ` is-${line.place}` : "") +
                (selected ? " is-selected" : "")
            }
            style={depth}
            role="treeitem"
            aria-selected={selected}
            aria-expanded={line.arrow ? line.open : undefined}
            title={line.name}
            onClick={() => {
                onSelect();
                onToggle();
            }}
            onContextMenu={(e) => {
                e.preventDefault();
                onSelect();
                onMenu(e);
            }}
            onMouseDown={(e) => {
                // No autoscroll on a middle click.
                if (e.button === 1) e.preventDefault();
            }}
            onAuxClick={(e) => {
                if (e.button === 1) onMiddle(e);
            }}
        >
            <Guides guides={line.guides} />
            <span className="zotflow-evo-sb-toggle">
                {line.arrow && (
                    <Icon name={line.open ? "chevron-down" : "chevron-right"} />
                )}
            </span>
            {icon && (
                <span className="zotflow-evo-sb-icon">
                    <Icon name={icon.name} fallback={icon.fallback} />
                </span>
            )}
            <span className="zotflow-evo-sb-name">{line.name}</span>
            {line.count !== undefined && (
                <span className="zotflow-evo-sb-count">{line.count}</span>
            )}
            {syncFailed !== undefined && (
                <span
                    className="zotflow-evo-sync-dot"
                    aria-label={`Sync failed: ${syncFailed}`}
                />
            )}
        </div>
    );
}
