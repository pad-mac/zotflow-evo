/**
 * ZotFlow Evo (fork): a Zotero image attachment in a tab of its own, fitted
 * to the tab. Arrows at the sides (and the arrow keys) go to the previous
 * and next image of the list it was opened from, in that list's order:
 * standalone images, and the images attached to its items. A click on the
 * image shows it at its own size (scrolling) and back. See FORK.md.
 */
import { ItemView, Scope } from "obsidian";
import * as React from "react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { workerBridge } from "bridge";
import { services } from "services/services";
import { Icon } from "ui/evo-library/parts";
import { IMAGE_VIEW_TYPE } from "ui/evo-image/open-image";
import { useImageUrl } from "ui/evo-image/use-image-url";

import type { ViewStateResult, WorkspaceLeaf } from "obsidian";
import type { ImageViewState } from "ui/evo-image/open-image";
import type { Root } from "react-dom/client";


interface Shown {
    key: string;
    title: string;
}

export function ImageStage({
    libraryID,
    image,
    index,
    count,
    onStep,
}: {
    libraryID: number;
    image: Shown;
    index: number;
    count: number;
    onStep: (by: -1 | 1) => void;
}) {
    const url = useImageUrl(libraryID, image.key);
    const [actual, setActual] = useState(false);
    useEffect(() => setActual(false), [image.key]);
    return (
        <div className="zotflow-image-view-body">
            <div
                className={
                    "zotflow-image-stage" + (actual ? " is-actual" : "")
                }
            >
                {url ? (
                    <img
                        src={url}
                        alt={image.title}
                        draggable={false}
                        title={actual ? "Fit to the tab" : "Show at its own size"}
                        onClick={() => setActual((a) => !a)}
                    />
                ) : (
                    <div className="zotflow-image-missing">
                        {url === null ? "The file is not available." : ""}
                    </div>
                )}
            </div>
            {index > 0 && (
                <button
                    type="button"
                    className="zotflow-image-step is-prev"
                    aria-label="Previous image"
                    title="Previous image (←)"
                    onClick={() => onStep(-1)}
                >
                    <Icon name="chevron-left" />
                </button>
            )}
            {index < count - 1 && (
                <button
                    type="button"
                    className="zotflow-image-step is-next"
                    aria-label="Next image"
                    title="Next image (→)"
                    onClick={() => onStep(1)}
                >
                    <Icon name="chevron-right" />
                </button>
            )}
            <div className="zotflow-image-caption">
                <span className="zotflow-image-caption-title">
                    {image.title}
                </span>
                {count > 1 && (
                    <span className="zotflow-image-caption-count">
                        {index + 1} / {count}
                    </span>
                )}
            </div>
        </div>
    );
}

export class ImageView extends ItemView {
    private root: Root | null = null;
    private state: ImageViewState | null = null;
    private sequence: Shown[] = [];
    private index = 0;
    /** Bumped by every load, so a late answer is dropped. */
    private loads = 0;

    constructor(leaf: WorkspaceLeaf) {
        super(leaf);
        this.scope = new Scope(this.app.scope);
        this.scope.register([], "ArrowLeft", () => {
            this.step(-1);
            return false;
        });
        this.scope.register([], "ArrowRight", () => {
            this.step(1);
            return false;
        });
    }

    getViewType() {
        return IMAGE_VIEW_TYPE;
    }

    getDisplayText() {
        return this.sequence[this.index]?.title || "Image";
    }

    getIcon() {
        return "image";
    }

    async onOpen() {
        this.contentEl.addClass("zotflow-evo-view", "zotflow-image-view");
        this.root = createRoot(this.contentEl);
        this.render();
    }

    async onClose() {
        this.root?.unmount();
        this.root = null;
    }

    async setState(
        state: ImageViewState,
        result: ViewStateResult,
    ): Promise<void> {
        if (state.libraryID && state.key) {
            this.state = {
                libraryID: state.libraryID,
                key: state.key,
                order: Array.isArray(state.order) ? state.order : [state.key],
            };
            await this.loadSequence();
        }
        return super.setState(state, result);
    }

    getState(): ImageViewState {
        return {
            libraryID: this.state?.libraryID ?? 0,
            key: this.sequence[this.index]?.key ?? this.state?.key ?? "",
            order: this.state?.order ?? [],
        };
    }

    private async loadSequence() {
        const state = this.state;
        if (!state) return;
        const load = ++this.loads;
        let sequence: Shown[] = [];
        try {
            sequence = await workerBridge.evoLibrary.imageSequence(
                state.libraryID,
                state.order,
            );
            if (!sequence.some((s) => s.key === state.key)) {
                // Not in the list (opened from a note): the image alone.
                sequence = await workerBridge.evoLibrary.imageSequence(
                    state.libraryID,
                    [state.key],
                );
            }
        } catch (e) {
            services.logService.error(
                "Failed to list the images",
                "EvoImage",
                e,
            );
        }
        if (load !== this.loads) return;
        if (!sequence.length) sequence = [{ key: state.key, title: "Image" }];
        this.sequence = sequence;
        this.index = Math.max(
            0,
            sequence.findIndex((s) => s.key === state.key),
        );
        this.shown();
    }

    private step(by: -1 | 1) {
        const next = this.index + by;
        if (next < 0 || next >= this.sequence.length) return;
        this.index = next;
        this.shown();
        this.app.workspace.requestSaveLayout();
    }

    /** The image to show changed. */
    private shown() {
        this.updateTitle();
        this.render();
    }

    private updateTitle() {
        const title = this.getDisplayText();
        this.containerEl
            .getElementsByClassName("view-header-title")[0]
            ?.setText(title);
        this.leaf.tabHeaderInnerTitleEl?.setText(title);
    }

    private render() {
        const image = this.sequence[this.index];
        if (!this.root || !this.state || !image) return;
        this.root.render(
            <ImageStage
                libraryID={this.state.libraryID}
                image={image}
                index={this.index}
                count={this.sequence.length}
                onStep={(by) => this.step(by)}
            />,
        );
    }
}
