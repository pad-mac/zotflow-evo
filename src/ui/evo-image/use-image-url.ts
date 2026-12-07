/** ZotFlow Evo (fork): a Zotero image's blob URL for a React component. */
import { useEffect, useState } from "react";

import { services } from "services/services";
import { acquireImageUrl, releaseImageUrl } from "ui/evo-image/image-source";

/** The blob URL of an image attachment while shown (null: none; undefined: loading). */
export function useImageUrl(
    libraryID: number,
    key: string,
): string | null | undefined {
    const [url, setUrl] = useState<string | null | undefined>(undefined);
    useEffect(() => {
        let live = true;
        setUrl(undefined);
        acquireImageUrl(libraryID, key).then(
            (u) => live && setUrl(u),
            (e: unknown) => {
                services.logService.error(
                    `Failed to load the image ${libraryID}/${key}`,
                    "EvoImage",
                    e,
                );
                if (live) setUrl(null);
            },
        );
        return () => {
            live = false;
            releaseImageUrl(libraryID, key);
        };
    }, [libraryID, key]);
    return url;
}
