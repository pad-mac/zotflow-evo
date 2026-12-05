/**
 * ZotFlow Evo (fork): list callouts built into the plugin, ported from List
 * Callouts, Improved (see `model.ts`). The callouts are the ones of the
 * settings' "List callouts" page: a highlight and a comment of each Zotero
 * colour (utils/evo-list-callouts.ts). While the List Callouts Improved
 * plugin itself is enabled, it draws them and these stay off, so that a
 * line does not get two markers. See FORK.md.
 */
import { debounce, MarkdownView } from "obsidian";

import { services } from "services/services";
import {
    cycleCalloutChanges,
    removeCalloutChanges,
} from "ui/editor/list-callouts/commands";
import {
    calloutExtension,
    calloutsConfigField,
    setConfig,
} from "ui/editor/list-callouts/extension";
import {
    CalloutPatterns,
    HIDE_BULLETS_CLASS,
    NO_CALLOUTS,
} from "ui/editor/list-callouts/model";
import { buildPostProcessor } from "ui/editor/list-callouts/post-processor";
import { calloutsOf } from "utils/evo-list-callouts";

import type { EditorView } from "@codemirror/view";
import type { Editor, EditorChange, Plugin } from "obsidian";
import type { Callout, CalloutConfig } from "ui/editor/list-callouts/model";

/** The id of the plugin these are ported from. */
export const STANDALONE_PLUGIN_ID = "list-callouts-improved";

interface Host {
    plugin: Plugin;
    /** The standalone plugin is enabled. */
    standalone: () => boolean;
}

let host: Host | null = null;
let callouts: Callout[] = [];
let editorConfig: CalloutConfig = NO_CALLOUTS;
let readingConfig: CalloutConfig = NO_CALLOUTS;
let commandConfig: CalloutConfig = NO_CALLOUTS;
let hideBullets = false;
/** What the reading views were last rendered with, to render them again only on a change. */
let renderedKey = "";

/** Whether List Callouts Improved itself draws the callouts (and these are off). */
export function standaloneListCallouts(): boolean {
    return host?.standalone() ?? false;
}

function compute(): void {
    const settings = services.settings.evoListCallouts;
    const active = !!settings?.enabled && !standaloneListCallouts();
    callouts = active && settings ? calloutsOf(settings) : [];
    hideBullets = active && !!settings?.hideBullets;
    if (!callouts.length) {
        editorConfig = readingConfig = commandConfig = NO_CALLOUTS;
        return;
    }
    const patterns = new CalloutPatterns(callouts, {
        hideBullets,
        colorNestedItems: !!settings?.colorNestedItems,
        tagCallouts: true,
        highlights: true,
        highlightRequiresSpace: true,
    });
    editorConfig = patterns.editorConfig();
    readingConfig = patterns.postProcessorConfig();
    commandConfig = patterns.commandConfig();
}

function documents(plugin: Plugin): Document[] {
    const docs = new Set<Document>([document]);
    plugin.app.workspace.iterateAllLeaves((leaf) => {
        docs.add(leaf.getContainer().doc);
    });
    return [...docs];
}

function markdownViews(plugin: Plugin): MarkdownView[] {
    return plugin.app.workspace
        .getLeavesOfType("markdown")
        .map((leaf) => leaf.view)
        .filter((view): view is MarkdownView => view instanceof MarkdownView);
}

const rerenderReadingViews = debounce(
    () => {
        if (!host) return;
        for (const view of markdownViews(host.plugin)) {
            if (view.getMode() === "preview") view.previewMode.rerender(true);
        }
    },
    600,
    true,
);

/** Bring the open editors, reading views and windows in step with the settings. */
export function refreshListCallouts(): void {
    if (!host) return;
    compute();
    const { plugin } = host;
    for (const doc of documents(plugin)) doc.body.toggleClass(HIDE_BULLETS_CLASS, hideBullets);
    for (const view of markdownViews(plugin)) {
        // `cm` is the editor's CodeMirror view; not part of the public API.
        const cm = (view.editor as unknown as { cm?: EditorView }).cm;
        cm?.dispatch({ effects: [setConfig.of(editorConfig)] });
    }
    const key = JSON.stringify([callouts, readingConfig.colorNestedItems]);
    if (key !== renderedKey) {
        renderedKey = key;
        rerenderReadingViews();
    }
}

function applyChanges(editor: Editor, changes: EditorChange[]): void {
    if (changes.length) editor.transaction({ changes });
}

export function registerListCallouts(plugin: Plugin): void {
    host = {
        plugin,
        standalone: () => {
            const plugins = (plugin.app as unknown as {
                plugins?: { enabledPlugins?: Set<string> };
            }).plugins;
            return !!plugins?.enabledPlugins?.has(STANDALONE_PLUGIN_ID);
        },
    };
    compute();
    renderedKey = JSON.stringify([callouts, readingConfig.colorNestedItems]);

    plugin.registerEditorExtension([
        calloutsConfigField.init(() => editorConfig),
        calloutExtension,
    ]);
    plugin.registerMarkdownPostProcessor(
        buildPostProcessor(() => readingConfig),
        10000,
    );

    plugin.addCommand({
        id: "evo-list-callout-next",
        name: "Next list callout",
        editorCallback: (editor) =>
            applyChanges(editor, cycleCalloutChanges(editor, commandConfig, callouts, 1)),
    });
    plugin.addCommand({
        id: "evo-list-callout-previous",
        name: "Previous list callout",
        editorCallback: (editor) =>
            applyChanges(editor, cycleCalloutChanges(editor, commandConfig, callouts, -1)),
    });
    plugin.addCommand({
        id: "evo-list-callout-remove",
        name: "Remove list callout",
        editorCallback: (editor) =>
            applyChanges(editor, removeCalloutChanges(editor, commandConfig)),
    });

    // A pop-out window has a body of its own.
    plugin.registerEvent(
        plugin.app.workspace.on("window-open", (win) => {
            win.doc.body.toggleClass(HIDE_BULLETS_CLASS, hideBullets);
        }),
    );
    // The standalone plugin may have been turned on or off meanwhile.
    let standalone = standaloneListCallouts();
    plugin.registerEvent(
        plugin.app.workspace.on("layout-change", () => {
            const now = standaloneListCallouts();
            if (now === standalone) return;
            standalone = now;
            refreshListCallouts();
        }),
    );
    plugin.app.workspace.onLayoutReady(() => refreshListCallouts());
    plugin.register(() => {
        for (const doc of documents(plugin)) doc.body.removeClass(HIDE_BULLETS_CLASS);
        host = null;
    });
}
