/**
 * ZotFlow Evo (fork): a Zotero API key that could not be read at startup.
 *
 * Keys live in Obsidian's SecretStorage, which can fail to read while the
 * system keychain is not ready. Once the workspace is up the empty ones are
 * read again; a key still missing while libraries are set up (so one was
 * entered before) is reported once, instead of the library just being
 * empty. See FORK.md.
 */
import { services } from "services/services";
import { recoverCredentials } from "utils/credentials";

import type { SecretStorage } from "obsidian";
import type { ZotFlowSettings } from "settings/types";

export interface KeyRecoveryHost {
    settings: ZotFlowSettings;
    app: { secretStorage: SecretStorage };
    saveSettings(): Promise<void>;
}

/** Libraries are set up but there is no key: one was there and is gone. */
export function keyLooksLost(settings: Pick<ZotFlowSettings, "zoteroapikey" | "librariesConfig">): boolean {
    return !settings.zoteroapikey && Object.keys(settings.librariesConfig ?? {}).length > 0;
}

export async function recoverEvoKey(host: KeyRecoveryHost): Promise<void> {
    const found = recoverCredentials(host.settings, host.app.secretStorage);
    if (found.length) {
        services.logService.info(
            `Read again after startup: ${found.join(", ")}`,
            "EvoKeyRecovery",
        );
        // Also hands the key to the worker and the services.
        await host.saveSettings();
        return;
    }
    if (keyLooksLost(host.settings)) {
        services.logService.warn(
            "No Zotero API key could be read, though libraries are set up",
            "EvoKeyRecovery",
        );
        services.notificationService.notify(
            "warning",
            "ZotFlow could not read your Zotero API key. Enter it again under Settings → Sync.",
        );
    }
}
