/**
 * ZotFlow Evo (fork): opening a Zotero image in the image tab (view.tsx),
 * kept apart from the view so that callers do not load it.
 */
import { listOrderFor } from "ui/evo-image/list-order";

import type { App } from "obsidian";

export const IMAGE_VIEW_TYPE = "zotflow-image-view";

export interface ImageViewState extends Record<string, unknown> {
    libraryID: number;
    key: string;
    /** The list's top-level keys, in its order, to step through. */
    order: string[];
}

/**
 * Open an image attachment in the image tab (the one already open, else a
 * new one), to step through the images of the list `listKey` is in.
 */
export async function openImage(
    app: App,
    libraryID: number,
    key: string,
    listKey: string = key,
): Promise<void> {
    const state: ImageViewState = {
        libraryID,
        key,
        order: listOrderFor(libraryID, listKey),
    };
    const leaf =
        app.workspace.getLeavesOfType(IMAGE_VIEW_TYPE)[0] ??
        app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: IMAGE_VIEW_TYPE, active: true, state });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    void app.workspace.revealLeaf(leaf);
}
