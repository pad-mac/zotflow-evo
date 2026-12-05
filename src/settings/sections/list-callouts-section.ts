/**
 * ZotFlow Evo (fork): the "List callouts" page. A highlight and a comment
 * of each Zotero colour, each with its syntax (what source notes and drops
 * write in front of it), icon and colour, drawn as list callouts by the
 * code ported from List Callouts, Improved (ui/editor/list-callouts). See
 * FORK.md.
 */
import { FuzzySuggestModal, getIconIds, setIcon } from "obsidian";

import { standaloneListCallouts } from "ui/editor/list-callouts";
import {
    CALLOUT_COLORS,
    defaultListCallouts,
    normalizeListCallouts,
    rgbToHex,
    hexToRgb,
} from "utils/evo-list-callouts";
import { DEFAULT_TAG_NAMES } from "utils/evo-annotation-colors";

import type ZotFlow from "main";
import type { App, FuzzyMatch, Setting, SettingDefinitionItem, SettingGroupItem } from "obsidian";
import type { SettingKey } from "settings/types";
import type { CalloutKind, EvoCalloutEntry, EvoListCallouts } from "utils/evo-list-callouts";

const KIND_LABEL: Record<CalloutKind, string> = {
    highlight: "highlight",
    comment: "comment",
};

/** "yellow" → "Yellow". */
const colorName = (hex: string) => {
    const name = DEFAULT_TAG_NAMES[hex] ?? hex;
    return name.charAt(0).toUpperCase() + name.slice(1);
};

/** Obsidian's icons (those of other plugins too), searchable by name. */
class IconSuggestModal extends FuzzySuggestModal<string> {
    constructor(
        app: App,
        private readonly onPick: (icon: string) => void,
    ) {
        super(app);
        this.setPlaceholder("Search icons…");
        this.modalEl.addClass("zotflow-lc-icon-modal");
    }

    getItems(): string[] {
        return getIconIds();
    }

    getItemText(icon: string): string {
        return icon.replace(/^lucide-/, "");
    }

    renderSuggestion(match: FuzzyMatch<string>, el: HTMLElement): void {
        el.addClass("zotflow-lc-icon-suggestion");
        setIcon(el.createSpan({ cls: "zotflow-lc-icon-suggestion-icon" }), match.item);
        el.createSpan({ text: this.getItemText(match.item) });
    }

    onChooseItem(icon: string): void {
        this.onPick(icon);
    }
}

export class ListCalloutsSection {
    constructor(private readonly plugin: ZotFlow) {}

    private get value(): EvoListCallouts {
        return normalizeListCallouts(
            this.plugin.settings.evoListCallouts,
            this.plugin.settings.evoAnnotationTagNames,
        );
    }

    private async save(change: (v: EvoListCallouts) => void): Promise<void> {
        const next = this.value;
        change(next);
        this.plugin.settings.evoListCallouts = next;
        await this.plugin.saveSettings();
    }

    getDefinitions(): SettingDefinitionItem<SettingKey>[] {
        return [
            {
                type: "group",
                heading: "List callouts",
                items: [
                    this.toggle("Draw list callouts", this.enabledDesc(), "enabled"),
                    this.toggle(
                        "Icon instead of the bullet",
                        "The callout's icon stands where the list's bullet or number would be (a checkbox stays). Not for callouts started by a tag anywhere but the start.",
                        "hideBullets",
                    ),
                    this.toggle(
                        "Colour nested items",
                        "Items nested under a callout take its colour, until one starts a callout of its own.",
                        "colorNestedItems",
                    ),
                ],
            },
            this.table("highlight", "Highlights", "Written in front of a highlight in source notes and when one is dropped into a note. A tag (#hl/red) starts a callout wherever it is on an item's first line; anything else only at its start."),
            this.table("comment", "Comments", "Written in front of a comment in source notes and when one is dropped into a note. Empty: nothing is written."),
            {
                type: "group",
                heading: "",
                items: [
                    {
                        name: "Reset to defaults",
                        desc: "Puts every syntax, icon and colour above back as it came.",
                        render: (setting) => {
                            setting.addButton((button) => {
                                button.setButtonText("Reset").onClick(async () => {
                                    const fresh = defaultListCallouts(this.plugin.settings.evoAnnotationTagNames);
                                    await this.save((v) => {
                                        v.highlight = fresh.highlight;
                                        v.comment = fresh.comment;
                                    });
                                    this.plugin.refreshSettingTab();
                                });
                            });
                        },
                    },
                ],
            },
        ];
    }

    private toggle(
        name: string,
        desc: string | DocumentFragment,
        key: "enabled" | "hideBullets" | "colorNestedItems",
    ): SettingGroupItem<SettingKey> {
        return {
            name,
            desc,
            render: (setting) => {
                setting.addToggle((toggle) => {
                    toggle.setValue(this.value[key]).onChange(async (on) => {
                        await this.save((v) => {
                            v[key] = on;
                        });
                    });
                });
            },
        };
    }

    private enabledDesc(): DocumentFragment {
        return createFragment((f) => {
            f.appendText(
                "Highlights and comments in lists are drawn in their colour, led by their icon, in the editor and in reading view. Ported from List Callouts, Improved by danyim (after mgmeyers' List Callouts). Changes to a syntax reach source notes when they are next updated.",
            );
            if (standaloneListCallouts()) {
                f.createEl("br");
                f.createSpan({
                    cls: "mod-warning",
                    text: "The List Callouts Improved plugin is enabled, so it draws the callouts and these are paused. Disable it to use these.",
                });
            }
        });
    }

    private table(kind: CalloutKind, heading: string, desc: string): SettingDefinitionItem<SettingKey> {
        return {
            type: "group",
            heading,
            items: [
                { name: "Syntax, icon and colour", desc },
                ...CALLOUT_COLORS.map(
                    (hex): SettingGroupItem<SettingKey> => ({
                        name: `${colorName(hex)} ${KIND_LABEL[kind]}`,
                        render: (setting) => this.row(setting, kind, hex),
                    }),
                ),
            ],
        };
    }

    private row(setting: Setting, kind: CalloutKind, hex: string): void {
        setting.settingEl.addClass("zotflow-lc-setting");
        const swatch = createSpan({ cls: "zotflow-evo-swatch" });
        swatch.setCssProps({ "--zotflow-evo-swatch": `#${hex}` });
        setting.nameEl.prepend(swatch);

        const entry = (): EvoCalloutEntry => this.value[kind][hex]!;
        const preview = setting.descEl.createDiv({ cls: "zotflow-lc-preview" });
        const paint = () => this.preview(preview, entry(), `${colorName(hex)} ${KIND_LABEL[kind]}`);
        paint();

        const update = async (patch: Partial<EvoCalloutEntry>) => {
            await this.save((v) => {
                v[kind][hex] = { ...v[kind][hex]!, ...patch };
            });
            paint();
        };

        setting.addText((text) => {
            text.setPlaceholder("None")
                .setValue(entry().syntax)
                .onChange((value) => update({ syntax: value.trim() }));
            text.inputEl.addClass("zotflow-lc-syntax-input");
            text.inputEl.setAttribute("aria-label", "Syntax");
        });

        setting.addExtraButton((button) => {
            const show = () => {
                const icon = entry().icon;
                button.setIcon(icon || "lucide-type");
                button.setTooltip(icon ? `Icon: ${icon.replace(/^lucide-/, "")} (click to change)` : "No icon: the syntax is shown (click to pick one)");
            };
            show();
            button.extraSettingsEl.addClass("zotflow-lc-icon-button");
            button.onClick(() => {
                new IconSuggestModal(this.plugin.app, (icon) => {
                    void update({ icon }).then(show);
                }).open();
            });
        });

        setting.addColorPicker((picker) => {
            picker.setValue(rgbToHex(entry().color)).onChange((value) => update({ color: hexToRgb(value) }));
        });
    }

    /** One list line as the editor draws it: the band, the icon (or the syntax) and some text. */
    private preview(el: HTMLElement, entry: EvoCalloutEntry, label: string): void {
        el.empty();
        const container = el.createDiv({ cls: "zotflow-lc-callout-container" });
        const view = container.createDiv({
            cls: "markdown-source-view cm-s-obsidian mod-cm6 is-live-preview",
        });
        const line = view.createDiv({
            cls: "HyperMD-list-line HyperMD-list-line-1 cm-line zotflow-lc-preview-line",
        });
        if (entry.syntax) {
            line.addClass("zotflow-lc-list-callout");
            line.setCssProps({ "--zotflow-lc-callout-color": entry.color });
        }
        line.createSpan({ cls: "cm-formatting cm-formatting-list cm-formatting-list-ul cm-list-1" }, (span) => {
            span.createSpan({ cls: "list-bullet", text: "-" });
            span.appendText(" ");
        });
        if (entry.syntax) line.createSpan({ cls: "zotflow-lc-list-bg" });
        if (entry.syntax) {
            line.createSpan({ cls: "zotflow-lc-list-marker" }, (span) => {
                if (entry.icon) setIcon(span, entry.icon);
                else span.appendText(entry.syntax);
            });
        }
        line.createSpan({
            cls: "cm-list-1",
            text: entry.syntax ? ` ${label}, as a list item` : `${label}: no syntax, a plain list item`,
        });
    }
}
