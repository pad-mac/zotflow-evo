/**
 * ZotFlow Evo: `services/evo-sync-health.ts` — which libraries the last
 * sync could not finish. Not covered: the status bar and the library row's
 * dot (Obsidian), only the state they show.
 */
import { describe, expect, it, vi } from "vitest";

import { ALL, nextSyncHealth, shortSyncError } from "services/evo-sync-health";

import type { SyncHealth } from "services/evo-sync-health";
import type { ITaskInfo } from "types/tasks";

vi.mock("bridge", () => ({ workerBridge: {} }));
vi.mock("services/services", () => ({ services: {} }));
vi.mock("ui/start-sync", () => ({ startSync: vi.fn() }));

function task(over: Partial<ITaskInfo>): ITaskInfo {
    return {
        id: "t",
        type: "sync",
        status: "completed",
        displayText: "",
        progress: { completed: 1, total: 1, message: "" },
        createdTime: 0,
        canCancel: false,
        ...over,
    };
}

const empty: SyncHealth = new Map();

describe("nextSyncHealth", () => {
    it("records each failed library of a full sync", () => {
        const s = nextSyncHealth(
            empty,
            task({
                result: {
                    successCount: 1,
                    failCount: 2,
                    errors: [
                        { libraryID: 1, library: "My Library", message: "Network Request Failed: net::ERR_NAME_NOT_RESOLVED" },
                        { libraryID: 2, library: "Group", message: "HTTP 500" },
                    ],
                },
            }),
        );
        expect([...s.entries()]).toEqual([
            [1, { library: "My Library", message: "No connection" }],
            [2, { library: "Group", message: "HTTP 500" }],
        ]);
    });

    it("a full sync that ran clears every earlier failure", () => {
        const before = new Map([
            [1, { library: "A", message: "x" }],
            [ALL, { library: "Sync", message: "y" }],
        ]);
        expect(nextSyncHealth(before, task({ result: { successCount: 1, failCount: 0, errors: [] } })).size).toBe(0);
    });

    it("a library sync touches only its own library", () => {
        const before = new Map([
            [1, { library: "A", message: "x" }],
            [2, { library: "B", message: "x" }],
        ]);
        const s = nextSyncHealth(
            before,
            task({ input: { libraryId: 2, library: "B" }, result: { successCount: 1, failCount: 0, errors: [] } }),
        );
        expect([...s.keys()]).toEqual([1]);
    });

    it("a sync that failed as a whole (offline) is one entry", () => {
        const s = nextSyncHealth(empty, task({ status: "failed", error: "Device is offline" }));
        expect([...s.entries()]).toEqual([[ALL, { library: "Sync", message: "No connection" }]]);
    });

    it("a cancelled sync, or another task, changes nothing", () => {
        const before = new Map([[1, { library: "A", message: "x" }]]);
        expect(nextSyncHealth(before, task({ status: "cancelled" }))).toBe(before);
        expect(nextSyncHealth(before, task({ type: "batch-create-notes" }))).toBe(before);
        expect(nextSyncHealth(before, task({ status: "running" }))).toBe(before);
    });
});

describe("shortSyncError", () => {
    it("names a lost connection", () => {
        expect(shortSyncError("Pull Items failed: Network Request Failed: Network Error: net::ERR_NETWORK_IO_SUSPENDED")).toBe(
            "No connection",
        );
    });
    it("keeps the first clause of anything else", () => {
        expect(shortSyncError("Forbidden: key has no access")).toBe("Forbidden");
    });
});
