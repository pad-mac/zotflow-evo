/**
 * ZotFlow Evo (fork): a standalone image attachment shown in the item pane,
 * fitted and centred. A double click opens it in the image tab; dragging it
 * into a note embeds it from Zotero (`zotero://select/…`), not as a vault
 * file. Under it its size in pixels.
 */
import React, { useState } from "react";

import { setItemsDrag } from "ui/evo-library/actions";
import { openImage } from "ui/evo-image/open-image";
import { useImageUrl } from "ui/evo-image/use-image-url";

import type { App } from "obsidian";

export function ImagePreview({
    app,
    libraryID,
    imageKey,
    title,
}: {
    app: App;
    libraryID: number;
    imageKey: string;
    title: string;
}) {
    const url = useImageUrl(libraryID, imageKey);
    const [size, setSize] = useState<{ w: number; h: number } | null>(null);
    return (
        <div className="zotflow-image-preview">
            <div className="zotflow-image-preview-frame">
                {url ? (
                    <img
                        src={url}
                        alt={title}
                        title="Double-click to open; drag into a note to embed it"
                        draggable
                        onLoad={(e) =>
                            setSize({
                                w: e.currentTarget.naturalWidth,
                                h: e.currentTarget.naturalHeight,
                            })
                        }
                        onDoubleClick={() =>
                            void openImage(app, libraryID, imageKey)
                        }
                        onDragStart={(e) => {
                            if (
                                !setItemsDrag(e.dataTransfer, [
                                    {
                                        libraryID,
                                        key: imageKey,
                                        itemType: "attachment",
                                        title,
                                        attachment: "image",
                                    },
                                ])
                            )
                                e.preventDefault();
                        }}
                    />
                ) : (
                    <span className="zotflow-image-preview-missing">
                        {url === null ? "The file is not available." : ""}
                    </span>
                )}
            </div>
            {size && (
                <div className="zotflow-image-preview-meta">
                    {size.w} × {size.h} px
                </div>
            )}
        </div>
    );
}
