/**
 * ZotFlow Evo (fork): the order of the items in the library list last
 * shown or used, so the image tab steps through images as the list sorts
 * them. Each list (browser, collection tab, items block) tells this when
 * its rows or their order change, and when one of its rows is selected.
 */

let last: { libraryID: number; keys: string[] } | null = null;

export function rememberListOrder(libraryID: number, keys: string[]): void {
    last = { libraryID, keys };
}

/** The keys of the last list holding `key` in `libraryID`, or just it. */
export function listOrderFor(libraryID: number, key: string): string[] {
    if (last?.libraryID === libraryID && last.keys.includes(key)) {
        return last.keys;
    }
    return [key];
}
