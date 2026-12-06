/**
 * A Zotero note's title is its first line (Zotero derives it from there, and
 * so does `itemTitle()` in `db/normalize.ts`). In the note editor that line
 * is shown as the title, with a thin separator under it; the body follows.
 * It stays an ordinary line: editing it edits the note, and so its title.
 *
 * Not where Obsidian's live preview draws the line as a widget of its own
 * (a table, a callout, a fence, math, frontmatter, a comment): styling a
 * line that is not shown would only shift the widget.
 */

import { StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";

import type { EditorState, Extension } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";

/** Lines live preview replaces with a widget: never styled as the title. */
const WIDGET_LINE_RE = /^\s{0,3}(?:>|\||```|~~~|\$\$|---|<!--|%%)/;

/** Whether a note whose first line is `line` shows it as its title. */
export function showsTitle(line: string): boolean {
    return !WIDGET_LINE_RE.test(line);
}

class SeparatorWidget extends WidgetType {
    eq(): boolean {
        return true;
    }

    /** In the editor's own document (it may be in a popout window). */
    toDOM(view: EditorView): HTMLElement {
        return view.dom.win.createDiv({
            cls: "zotflow-note-separator",
            attr: { "aria-hidden": "true" },
        });
    }

    /** Clicks land in the text around it, not on it. */
    ignoreEvent(): boolean {
        return false;
    }
}

const titleLine = Decoration.line({ class: "zotflow-note-title" });
const separator = Decoration.widget({
    widget: new SeparatorWidget(),
    block: true,
    side: 1,
});

function decorate(state: EditorState): DecorationSet {
    const first = state.doc.line(1);
    if (!showsTitle(first.text)) return Decoration.none;
    return Decoration.set([
        titleLine.range(first.from),
        separator.range(first.to),
    ]);
}

/**
 * The first line as the title, the separator under it. A state field, not a
 * view plugin: CodeMirror takes block widgets only from the state.
 */
export function noteTitleExtension(): Extension {
    return StateField.define<DecorationSet>({
        create: decorate,
        // Reads the first line only, so recomputing is as cheap as mapping.
        update: (value, tr) => (tr.docChanged ? decorate(tr.state) : value),
        provide: (field) => EditorView.decorations.from(field),
    });
}
