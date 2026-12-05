/**
 * ZotFlow Evo (fork): ported from List Callouts, Improved
 * (https://github.com/danyim/obsidian-list-callouts-improved, 1.11.0,
 * GPL-3.0-or-later; itself a fork of mgmeyers/obsidian-list-callouts), as
 * permitted by GPLv3 section 13 for this AGPL-3.0 plugin: its `settings.ts`
 * (the callout and config types) and the pattern building of its `main.ts`,
 * as pure functions. See FORK.md.
 */
import { calloutTag, calloutsByTag } from "ui/editor/list-callouts/tags";

export interface Callout {
    /** What starts the callout: a character, or a whole tag (`#hl/yellow`). */
    char: string;
    /** `r, g, b`, the form the stylesheet's `rgb()`/`rgba()` calls take. */
    color: string;
    /** Same form as `color`; set, it paints just the marker. */
    markerColor?: string;
    icon?: string;
    /** Draw no marker at all, only the callout's color. */
    hideMarker?: boolean;
}

/** What a callout's marker shows: its character, its icon, or nothing. */
export type MarkerMode = "char" | "icon" | "none";

export function markerMode(callout: Callout): MarkerMode {
    if (callout.hideMarker) return "none";
    return callout.icon ? "icon" : "char";
}

/** The icon a callout's marker draws, if any (none while it is hidden). */
export function markerIcon(callout: Callout): string | undefined {
    return callout.hideMarker ? undefined : callout.icon;
}

/** The custom properties the stylesheet paints a callout from, as an inline style. */
export function calloutColorStyle(callout: Callout): string {
    let style = `--zotflow-lc-callout-color: ${callout.color}`;
    if (callout.markerColor) {
        style += `; --zotflow-lc-callout-marker-color: ${callout.markerColor}`;
    }
    return style;
}

/** `calloutColorStyle` applied to a rendered element. */
export function applyCalloutColors(el: HTMLElement, callout: Callout): void {
    el.setCssProps({ "--zotflow-lc-callout-color": callout.color });
    if (callout.markerColor) {
        el.setCssProps({
            "--zotflow-lc-callout-marker-color": callout.markerColor,
        });
    }
}

export interface CalloutConfig {
    callouts: Record<string, Callout>;
    /** The leading callout of a list item; null when there is none to match. */
    re: RegExp | null;
    /** Highlights (`==& text==`); null when off or nothing to match. */
    highlightRe: RegExp | null;
    /** Editor only: the opening `==& ` of a highlight closing on a later line. */
    highlightOpenRe?: RegExp | null;
    /** Editor only: the bullets preference (moves the bands). */
    hideBullets?: boolean;
    /** Whether the items nested under a callout take its colour. */
    colorNestedItems?: boolean;
    /** The tag callouts by lowercased tag name, or null. */
    tags?: Record<string, Callout> | null;
    /** Editor only: bumped to redraw markers. */
    iconRevision?: number;
}

/** The class the bullets preference puts on each window's body. */
export const HIDE_BULLETS_CLASS = "zotflow-lc-hide-bullets";

/**
 * The colour emoji Obsidian 1.14 reads straight after a highlight's opening
 * `==` (`==🔴text==`).
 */
const HIGHLIGHT_COLOR = "(🔴|🟥|🟠|🟧|🟡|🟨|🟢|🟩|🔵|🟦|🟣|🟪)?";

/** escape-string-regexp, inline. */
export function escapeRegExp(text: string): string {
    return text.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&").replace(/-/g, "\\x2d");
}

export interface CalloutOptions {
    hideBullets: boolean;
    colorNestedItems: boolean;
    /** A callout whose character is a tag colours an item with it anywhere on its first line. */
    tagCallouts: boolean;
    /** Colour `==& text==` highlights. */
    highlights: boolean;
    /** Whether `==& text==` needs the space. */
    highlightRequiresSpace: boolean;
}

/** The configs the renderers and commands take, from the callouts and options. */
export class CalloutPatterns {
    constructor(
        private readonly callouts: Callout[],
        private readonly opts: CalloutOptions,
    ) {}

    private calloutsByChar(): Record<string, Callout> {
        const record: Record<string, Callout> = {};
        for (const callout of this.callouts) record[callout.char] = callout;
        return record;
    }

    /** The callout characters as an alternation; '' when there are none. */
    private charPattern(): string {
        return this.callouts.map((c) => escapeRegExp(c.char)).join("|");
    }

    /** The characters an item can start with; tag callouts are found as tags instead. */
    private leadingPattern(): string {
        if (!this.opts.tagCallouts) return this.charPattern();
        return this.callouts
            .filter((c) => calloutTag(c) === null)
            .map((c) => escapeRegExp(c.char))
            .join("|");
    }

    private tagPattern(): CalloutConfig["tags"] {
        return this.opts.tagCallouts ? calloutsByTag(this.callouts) : null;
    }

    private listPattern(chars: string): RegExp | null {
        return chars
            ? new RegExp(
                  `(^\\s*[-*+](?: \\[.\\])? |^\\s*\\d+[\\.\\)](?: \\[.\\])? )(${chars}) `,
              )
            : null;
    }

    private highlightPattern(
        chars: string,
        form: "anchored" | "whole" | "opener",
    ): RegExp | null {
        if (!chars || !this.opts.highlights) return null;
        const space = this.opts.highlightRequiresSpace ? " " : " ?";
        switch (form) {
            case "anchored":
                return new RegExp(`^(${chars})${space}`);
            case "whole":
                return new RegExp(
                    `==${HIGHLIGHT_COLOR}(${chars})${space}(.*?)==`,
                    "g",
                );
            case "opener":
                return new RegExp(`==${HIGHLIGHT_COLOR}(${chars})${space}`, "g");
        }
    }

    editorConfig(iconRevision = 0): CalloutConfig {
        const chars = this.charPattern();
        return {
            callouts: this.calloutsByChar(),
            re: this.listPattern(this.leadingPattern()),
            highlightRe: this.highlightPattern(chars, "whole"),
            highlightOpenRe: this.highlightPattern(chars, "opener"),
            hideBullets: this.opts.hideBullets,
            colorNestedItems: this.opts.colorNestedItems,
            tags: this.tagPattern(),
            iconRevision,
        };
    }

    postProcessorConfig(): CalloutConfig {
        const chars = this.charPattern();
        const leading = this.leadingPattern();
        return {
            callouts: this.calloutsByChar(),
            re: leading ? new RegExp(`^(${leading}) `) : null,
            highlightRe: this.highlightPattern(chars, "anchored"),
            colorNestedItems: this.opts.colorNestedItems,
            tags: this.tagPattern(),
        };
    }

    /** The editor config with every character in its pattern, tags included. */
    commandConfig(): CalloutConfig {
        return {
            ...this.editorConfig(),
            re: this.listPattern(this.charPattern()),
        };
    }
}

/** A config that matches nothing (the callouts are off). */
export const NO_CALLOUTS: CalloutConfig = {
    callouts: {},
    re: null,
    highlightRe: null,
    tags: null,
};
