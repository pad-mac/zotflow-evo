/**
 * ZotFlow Evo (fork): which libraries the last sync could not finish, shown
 * as a small red sign (status bar, and a dot on the library's row in the
 * library browser) instead of a notice per library. A later sync that
 * covers a library clears it or sets it again. See FORK.md.
 *
 * `nextSyncHealth()` is the logic (pure, tested); `startEvoSyncHealth()`
 * wires it to the plugin.
 */
import { setIcon } from "obsidian";

import { services } from "services/services";
import { startSync } from "ui/start-sync";
import { fireAndForgetIn } from "utils/fire-and-forget";

import type { Plugin } from "obsidian";
import type { ITaskInfo } from "types/tasks";

const ff = fireAndForgetIn("EvoSyncHealth");

/** Why a library did not sync, keyed by library id; `ALL` when the whole sync failed before any library. */
export type SyncHealth = ReadonlyMap<number, SyncProblem>;
export interface SyncProblem {
    library: string;
    message: string;
}
export const ALL = -1;

/** A sync error as a few words: a lost connection says so. */
export function shortSyncError(message: string): string {
    if (
        /net::ERR_|Network ?(Request|Error)|Failed to fetch|offline|ENOTFOUND|ETIMEDOUT|ECONN|timed? ?out/i.test(
            message,
        )
    )
        return "No connection";
    const first = message.split(/[\n:]/)[0]?.trim() ?? "";
    return first.length > 80 ? first.slice(0, 79) + "…" : first || "Error";
}

/** The state after a sync task ended. */
export function nextSyncHealth(state: SyncHealth, task: ITaskInfo): SyncHealth {
    if (task.type !== "sync" || task.status === "cancelled") return state;
    if (task.status !== "completed" && task.status !== "failed") return state;
    const scope = task.input?.libraryId;
    const oneLibrary = typeof scope === "number" ? scope : undefined;
    const next = new Map(state);
    if (oneLibrary === undefined) next.clear();
    else next.delete(oneLibrary);

    if (task.status === "failed") {
        const message = shortSyncError(task.error ?? "");
        if (oneLibrary === undefined) next.set(ALL, { library: "Sync", message });
        else
            next.set(oneLibrary, {
                library: String(task.input?.library ?? oneLibrary),
                message,
            });
        return next;
    }
    // A sync that ran clears an earlier failure of the whole sync.
    next.delete(ALL);
    for (const e of task.result?.errors ?? [])
        next.set(e.libraryID, { library: e.library, message: shortSyncError(e.message) });
    return next;
}

/** The tooltip: one line per library. */
export function describeSyncHealth(state: SyncHealth): string {
    const lines = [...state.values()].map((p) => `${p.library}: ${p.message}`);
    return `Sync failed\n${lines.join("\n")}\nClick to sync again.`;
}

/* ---------------------------------------------------------------- */

let health: SyncHealth = new Map();
const listeners = new Set<(state: SyncHealth) => void>();

/** The current state, and every change of it. Returns an unsubscribe. */
export function subscribeSyncHealth(listener: (state: SyncHealth) => void): () => void {
    listeners.add(listener);
    listener(health);
    return () => listeners.delete(listener);
}

/** Starts following sync tasks; the status bar sign goes with the plugin. */
export function startEvoSyncHealth(plugin: Plugin): void {
    health = new Map();
    const item = plugin.addStatusBarItem();
    item.addClass("zotflow-evo-sync-health", "mod-clickable");
    item.hide();
    setIcon(item, "refresh-cw-off");
    item.setAttribute("data-tooltip-position", "top");
    plugin.registerDomEvent(item, "click", () => ff(startSync(), "Failed to start a sync"));

    const show = (state: SyncHealth) => {
        if (!state.size) {
            item.hide();
            return;
        }
        item.setAttribute("aria-label", describeSyncHealth(state));
        item.show();
    };
    const unsubscribe = subscribeSyncHealth(show);
    const unsubscribeTasks = services.eventHub.syncFinished.subscribe((task) => {
        health = nextSyncHealth(health, task);
        for (const l of listeners) l(health);
    });
    plugin.register(() => {
        unsubscribe();
        unsubscribeTasks();
        listeners.clear();
        health = new Map();
    });
}
