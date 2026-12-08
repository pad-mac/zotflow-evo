# ZotFlow Evo — fork notes

This is a personal fork of [duanxianpi/zotflow](https://github.com/duanxianpi/zotflow).
Read this file before changing or updating anything: it lists every
difference from upstream, where it lives and why, so a later merge or repair
does not have to rediscover them.

`AGENTS.md` is upstream's guide and still applies. Where it says the plugin id
is `zotflow`, read `zotflow-evo`.

## Repositories

| Repo | Upstream | Working branch |
| --- | --- | --- |
| `pad-mac/zotflow-evo` (this one, the plugin) | `duanxianpi/zotflow` | `dev` |
| `pad-mac/obsidian-zotero-reader-evo` (the reader, submodule at `reader/reader`) | `duanxianpi/obsidian-zotero-reader`, branch `zotflow` | `zotflow` |
| `pad-mac/zot-vitro-connector` (the browser extension that saves to ZotFlow, see "Browser connector") | `zotero/zotero-connectors` | `main` |

The reader fork's `master` is the plain Zotero reader and is not used. All
Obsidian-specific reader code is on `zotflow`.

The plugin repo holds no reader files. `reader/reader` is a pointer: the URL
in `.gitmodules` plus one pinned reader commit. After a reader change, push
the reader commit first, then commit the moved pointer here. A plugin tag
whose pinned reader commit is not pushed cannot be built.

## Differences from upstream

Keep this list complete. One entry per change, newest last.

### Plugin (`pad-mac/zotflow-evo`)

| Change | Where | Why |
| --- | --- | --- |
| Submodule URL points at the reader fork | `.gitmodules` | Reader changes are made in our fork. |
| Plugin id `zotflow-evo`, name "ZotFlow Evo" | `manifest.json` | With the original id, Obsidian offers to "update" to the official release and overwrites this build. |
| Removed the "Request Enhancement Pack beta" step and its line in the release notes | `.github/workflows/beta-release.yml` | It calls the upstream author's repo with a secret this fork does not have. |
| Removed the notify workflow | `.github/workflows/notify-enhancement-pack.yml` (deleted) | Same reason. |
| Beta builds also start from a version file or a manual run; the workflow then creates the tag itself | `.github/workflows/beta-release.yml`, `.github/beta-version` (new) | The environment this fork is maintained from can push branches but not tags. |
| Reader toolbar toggle: a header button per reader view, a command, a setting (`readerToolbarHidden`) | `src/ui/reader/chrome.ts` (new, all the logic). Hooks: `attachReaderChromeControls()` in the constructors and `...readerChromeOptions()` in the `initReader` options of `src/ui/reader/view.ts` and `local-view.ts`; `setToolbarHidden()` in `src/ui/reader/bridge.ts`; `registerReaderChromeCommands()` in `src/main.ts`; the key in `src/settings/types.ts`; the option and child-API types in `src/types/zotero-reader.d.ts` | Requested: hide the reader toolbar from the view header. (A comment popup switch existed from beta.2 to beta.3; removed, because the note strip keeps the popup away for PDFs by itself.) |
| Reader theme refresh on every `css-change`, not only on a light/dark flip | `requestReaderThemeRefresh()` in `src/ui/reader/chrome.ts`; one `else if` in the `css-change` handler of `view.ts` and `local-view.ts` | A theme, snippet or Style Settings change keeps the scheme but changes the colours. |
| Header toggle buttons no longer get `is-active` | `render()` in `src/ui/reader/chrome.ts` | `is-active` drew them as held down; the icon alone shows the state. |
| Note strip beside PDFs and snapshots: two more header buttons (strip on/off, list or beside the page), three commands, settings `readerNoteStripVisible`, `readerNoteStripList`, `readerNoteStripHighlights`, `readerNoteStripWidth` | `src/ui/reader/chrome.ts` (all the logic; `readerChromeOptions()` also returns `noteStrip`). Hooks: third argument of `attachReaderChromeControls()` (what the view shows) and `connectNoteStrip()` after `initReader` in `view.ts` and `local-view.ts`; `setNoteStrip()` and the `documentType` getter in `bridge.ts`; types `ReaderNoteStrip`, the `noteStrip` option, the `setNoteStrip` child API and the `noteStripChanged` event in `src/types/zotero-reader.d.ts` | The strip itself is in the reader (below). Its head (`banner`: the item's main creators with full names, year, title; `itemBanner()` in `worker/services/evo-library.ts`) is read in the worker, so it is sent after the reader is open rather than awaited while the view sets up; a local file shows its name. Until beta.5 the head was one line from a LiquidJS template (`readerNoteStripBanner`, no longer read or offered). The "highlights" switch and the width (dragging the strip's edge) are changed in the strip itself; the reader reports them (`noteStripChanged`) and `connectNoteStrip()` saves them and passes them on to the other open readers. `readerNoteStripList` replaced `readerNoteStripCollapsed` in beta.4 so that the list became the default for existing installs too. Once a document is open the header shows only the buttons that do something for its kind (`render()`; told by `connectNoteStrip()` through `readerOpened`): no strip button for an EPUB, no "beside the page" button for a snapshot. |
| `DisplayTitleService.renderTemplate()`: render any one-off template for an item, with the shortcuts `author`, `year`, `shortTitle`, `title` beside `item` | `src/worker/services/display-title.ts` (the method and `referenceShortcuts()`) | Used for the reference after a dropped highlight or comment. The shortcuts are ready to be a markdown link's text (square brackets become round) and are undefined when missing, so `{% if author %}` works. |
| Fork settings page "ZotFlow Evo" | `src/settings/sections/evo-section.ts` (new); one page entry in `src/settings/settings.ts`; two classes at the end of `styles.css` | Note strip, drop templates, automatic sync. |
| Drops from the reader into a note: `syntax + body + reference`. Syntax: the list callout syntax of its kind and colour (beta.32; see "Annotations as list callouts"). Body: a highlight's text in quotation marks, or the comment. Reference: one LiquidJS template for both (`evoDropLinkTemplate`). Until beta.32 there was text before and after per annotation colour, one table for highlights (`evoHighlightDrop`) and one for comments (`evoCommentDrop`); beta.33 removed both tables and clears them from `data.json` | `src/ui/editor/evo-drop.ts` (new, all the logic). Hooks: `handleReaderDrop()` call and the `evoSource` field in `src/ui/editor/citation-helper.ts`; fourth argument `extra` and `evoSource` in `handleSetDataTransferAnnotations` of `bridge.ts`; type `ReaderDragExtra` | Requested. A drop with Shift, Ctrl/Cmd or Alt held goes to upstream's citation formats as before. `evo-drop.ts` imports the worker bridge lazily because `citation-helper.ts` is also loaded by unit tests that have no bridge. The default reference leaves the page out where there is none (a snapshot): the template gets no `page` then, and `{% if page %}` is false. A stored template equal to an earlier default is replaced by the current one when the settings load (`src/settings/evo-upgrade.ts`, called in `loadSettings()` of `src/main.ts`; earlier defaults are listed in `PREVIOUS_DROP_LINK_TEMPLATES`). |
| A reader opens in a new tab in a pane at least 500 px wide: the current pane if it is, else the most recently used one that is | `src/utils/evo-reader-leaf.ts` (new); one line in `openAttachment()` in `src/utils/viewer.ts` | Requested. Uses `leaf.activeTime` (not in the public typings) for "most recently used", and the `.workspace-tabs` element for the width. Skipped on mobile. |
| Library browser: a tab laid out like Zotero's window — libraries and nested collections on the left, a table of the items in the middle (columns chosen by right-clicking the header, sorted by clicking it, resized by dragging its edges; a filter; optionally the items of sub-collections too), the focused item on the right (title; first two authors' full names and year; publication; abstract; below a line the annotations of the file it opens, as cards like the reader's note strip). Command `open-library-browser-tab` ("Open Zotero library in a tab") now opens it. A click selects (Ctrl/Cmd, Shift, arrows), a double click or Enter opens the item, dragged rows drop links to their source notes, a right-click offers open / source note / search / show in Zotero. An item without a PDF, EPUB or snapshot has a search button in the attachment column: Anna's Archive (setting `evoBookSearchUrl`) for "title first-author year" in Obsidian's web viewer, in a pane beside the browser (in the system browser when the web viewer core plugin is off or on mobile). Settings `evoLibraryColumns`, `evoCollectionColumns`, `evoColumnWidths`, `evoLibrarySort`, `evoLibrarySubcollections`, `evoLibraryPanes`, `evoBookSearchUrl` | `src/ui/evo-library/` (all new: `views.tsx` the three Obsidian views and their registration, `LibraryBrowser.tsx`, `CollectionPane.tsx`, `ItemTable.tsx` (only the rows on screen are drawn), `ItemDetails.tsx`, `parts.tsx` (icon, markdown, annotation card, change hook), `useItems.ts`, `menus.ts`, `actions.ts`); `src/utils/evo-library-model.ts` (the rules, tested); `src/worker/services/evo-library.ts` (the data). Hooks: `registerEvoLibrary()` in `src/main.ts`; the `evoLibrary` service in `src/worker/worker.ts` (type, instance, getter, `updateSettings`) and `src/bridge/index.ts`; the keys in `src/settings/types.ts`; styles at the end of `styles.css` | Requested. Data is read in the worker per scope (the collection tree; the rows of a library or collection with attachment and annotation counts; one item's details), never the whole tree, and read again after a sync or an edit (`treeChanged`, `syncFinished`, `annotationChanged`). The view's fields are named `evoScope`/`evoTarget`: `scope` would shadow Obsidian's keymap scope of the view. Anna's Archive changes its domain now and then; hence the setting. |
| A collection in a tab of its own (for a narrow pane): its name on top, its own table columns, a filter, the sub-collections switch and a button for its annotations. Opened from the library browser and from the sidebar tree by a middle click (a three-finger tap) or Ctrl/Cmd+right-click on a collection, or from its right-click menu ("Open in new tab") | `src/ui/evo-library/CollectionTab.tsx`, `views.tsx` (`EvoCollectionView`), `tree-hooks.ts` (the sidebar tree). Hooks in `src/ui/tree-view/Node.tsx`: start of `handleContextMenu` (`openCollectionFromTree`, `addCollectionMenuItems`) and an `onAuxClick` on the node | Requested. On macOS Ctrl+click is a right-click with Ctrl held, so it opens the tab too. |
| Annotation browser: every highlight and comment of a collection (or a library), grouped by item, colour or tag, then ordered by item (title or date added) or colour, then page; a colour filter; the item named after each annotation where the heading is not the item. Cards open the document at the annotation and drag into notes like the strip's. Setting `evoAnnotationLayout` | `src/ui/evo-library/AnnotationBrowser.tsx`, `views.tsx` (`EvoAnnotationsView`), `groupAnnotations()` in `utils/evo-library-model.ts`, `collectionAnnotations()` in the worker service | Requested. Tags are the annotations' own tags; one with several tags is listed under each, untagged ones under "No tag". All attachments of an item count, not only the primary one. |
| What "open an item" opens: a PDF before an EPUB before a web snapshot; a link (Google Books) or other file never counts; only several of the best kind (two PDFs; two EPUBs and no PDF; two snapshots and neither) ask which | `choosePrimaryAttachment()` in `src/utils/evo-library-model.ts`, used by `openItemPrimaryAttachment()` in `src/ui/tree-view/evo-browser.ts` (double click in the browser, source-note links) and by the details pane | Requested. Until beta.5 any two of PDF/EPUB/snapshot asked. |
| The old library tree as a tab (beta.3–beta.5): a click selects, a double click opens, drags drop source-note links | `src/ui/tree-view/evo-browser.ts`; hooks at the start of `handleOnClick`, `handleDoubleClick`, `handleDragStart` in `Node.tsx`; `disableMultiSelection={false}` in `TreeView.tsx`; `handleSourceLinkDrop()` in `citation-helper.ts`; the drop in `src/ui/editor/evo-link-drop.ts` | Superseded by the library browser; the command no longer opens it, but a tree tab restored from an older workspace still behaves so. The drop of source-note links is shared with the browser. |
| A click on a link to a source note opens the item's PDF, EPUB or snapshot instead of the note. Setting `evoSourceLinksOpenAttachment` (on) | `src/ui/evo-source-links.ts` (new): wraps `workspace.openLinkText` with monkey-around. Hook: `registerSourceNoteLinks()` in `src/main.ts` | Requested. Only a plain click on a plain link: a modifier click (Obsidian's "new tab / split / window"), a link to a heading or block, a call without a source path (quick switcher) and an item with nothing to open all open the note as before. Source notes are recognised by their frontmatter (`zotero-key` + `library-id`, or `zotflow-local-attachment`). |
| A link into a document that is not open yet lands on its target | `pendingNavigation` and `finishPendingNavigation()` in `view.ts` and `local-view.ts`; `readerNavigate()` keeps the target while the reader is not ready and it is passed as Zotero's `location` option to `initReader`; the option's type in `src/types/zotero-reader.d.ts` | Upstream's `readerNavigate()` returned when the bridge did not exist yet, which is always the case right after the view is created, so a page or annotation link opened the PDF at the last reading position. |
| Automatic sync both ways. Pull: Zotero's streaming service (`wss://stream.zotero.org/`) names the changed library, which is synced; one catch-up sync after every (re)connect. Push: 5 s after the last local change, at once when a reader is closed. Settings `autoSyncPull`, `autoSyncPush` (both on) | `src/services/evo-auto-sync.ts` (new: the logic in `EvoAutoSync`, the wiring in `startEvoAutoSync()`). Hooks: `startEvoAutoSync()` in the `onLayoutReady` callback and `refreshEvoAutoSync()` in `saveSettings()` / `onExternalSettingsChange()` of `src/main.ts`; `noteLocalEdit()` in `handleAnnotationsSaved` / `handleAnnotationsDeleted` of `view.ts`; `KeyService.getLibraryVersion()` in `src/worker/services/key.ts` | Requested. Zotero announces this device's own upload too; it is recognised by comparing the announced version with the local one, as Zotero's own client does (`xpcom/streamer.js`). Upstream's unused `autoSync` / `syncInterval` settings are left alone. |
| Library browser, beta.7: editing. Delete on the selection asks at its line ("Remove … from the collection?"; in a whole library: "Move … to the trash?"), Shift+Delete always asks to trash; Enter confirms, Escape leaves it. The same from the row's right-click menu. Rows dropped on a collection in the left pane (from any library tab, also across split panes; several at once) are added to it | `useRowEditing()` in `src/ui/evo-library/useItems.ts`, the question in `ItemTable.tsx`, `addItemsToCollection()` / `removeItemsFromCollection()` / `trashItems()` in `actions.ts`, the drop in `CollectionPane.tsx`; in the worker `addToCollection()`, `removeFromCollection()`, `trashItems()` of `src/worker/services/evo-library.ts` (through `mutateItems()`, so the edit is pushed by the sync; `noteLocalEdit()` schedules the push) | Requested. Only in libraries ZotFlow syncs both ways and the key may write to (`assertWritable()`); notes only with notes access. Removing takes an item out of this collection only, not out of the ones inside it. A drag of rows carries `application/x-zotflow-evo-items` (`{ libraryID, keys }`) and a type naming the library, so a collection of another library refuses the drop while it is dragged over. Trash is Zotero's (`deleted`), restorable there. |
| Library browser, beta.7: collections. No folder icons. Right-click → "Pin to the top": the collection, with everything inside it, stands above the libraries, out of its parent. Collections are ordered by dragging them among their siblings (pinned ones among the pinned); the order is kept. Settings `evoPinnedCollections` (`"libraryID:key"`), `evoCollectionOrder` (`"libraryID:parentKey"` → keys) | `CollectionPane.tsx`; `splitPinned()`, `orderTree()`, `orderSiblings()`, `moveKey()` in `src/utils/evo-library-model.ts` (tested) | Requested. Collections not in a stored order (new ones) follow it by name. |
| Library browser, beta.7: the table and the item pane. Dragging the title column's edge moves the border between it and the next column (the title takes the rest, so its own width cannot be set); listened for on the document, not the 6 px handle. Linked files are marked in the attachment column (`file-symlink`) and opening one says it is not supported instead of a failed download. Titles with `<i>`/`<em>` are drawn in italics (table, item pane, annotation headings, the strip's head); other markup is left out and the filter ignores it. Item pane: the head (title, authors, year on its own line in tabular figures, publication, files) stays put; a long abstract scrolls in a section of its own (up to 35 %); the annotations scroll below. A toolbar button shows and hides the pane (`evoLibraryDetailsShown`). New icon for "annotations of this collection" (`message-square-quote`, else `quote`) | `resizeColumns()` in `evo-library-model.ts`, `ItemTable.tsx`; `attachmentKind()` (`linked`), `notifyLinkedFile()` and a check in `openAttachment()` of `src/utils/viewer.ts`, `openItemPrimaryAttachment()` in `evo-browser.ts`; `titleRuns()` / `plainTitle()` and `Title` in `parts.tsx`; `ItemDetails.tsx`; `iconOr()` in `parts.tsx` | Requested. The "user" fix of the resize: the drag worked for other columns, but most drags are of the title's edge. Linked files: ZotFlow cannot reach files outside Zotero's storage; supporting them is left for later. |
| The selected item in a pane of its own: command "Open the selected Zotero item in a pane" opens it beside the active pane; it follows the item focused last in any library or collection tab | `DetailsTab` in `ItemDetails.tsx`, `EvoDetailsView` in `views.tsx`, `src/ui/evo-library/selection.ts` (the last selection, published by both tables) | Requested. |
| Obsidian's header (title, back/forward, more options) is hidden above the library browser, collection tabs, the annotation browser and the item pane; their own toolbars hold what is needed. On a phone it stays | class `zotflow-evo-headerless` on the view's `containerEl` (`views.tsx`), rule in `styles.css` | Requested. |
| Commands "Filter the Zotero table" (Ctrl/Cmd+F, only in a library or collection tab: the cursor goes to the filter field) and "Search My Library" (Ctrl/Cmd+Alt+F: opens the library browser on the first library, cursor in the filter field). Arrow down or Enter in the filter goes to the table | `src/ui/evo-workspace.ts`; `BrowserControl` in `LibraryBrowser.tsx`, `focusFilter()` / `goTo()` of the views | Requested, with these defaults; they can be changed under Hotkeys. Obsidian's own Ctrl/Cmd+F needs an editor, so it does not compete in these tabs (the first command's check passes only there). Default hotkeys are discouraged by Obsidian's guidelines; lint warns. |
| Save a file from the web viewer to the selected item, in Zotero's storage: a paperclip button in every web viewer pane's header (a menu names the target: the item focused last in a library tab, else the one a search was opened for), "Save link to …" in Obsidian's link menu where the web viewer offers it, and a command. The file is got, in this order: with an Anna's Archive key (setting, kept in secret storage), the member API (`/dyn/api/fast_download.json?md5=…&key=…`) for the MD5 in the address; the PDF Anna's viewer has loaded (pdf.js `getData()` in the page); the address itself or a file address in it; inside the page with its login. It is uploaded with Zotero's file upload protocol (attachment item, authorisation, upload, register) and a sync brings it here. Its name: the template `evoAttachFilename` (default `lastname_year_shorttitle`, lower case) over `lastName`, `year`, `shortTitle` (else the title), made safe for file systems. The search pane opens 640 px wide | `src/ui/evo-library/attach-file.ts` (new); `sniffFile()`, `md5FromUrl()`, `embeddedUrls()`, `sanitizeFilename()` in `evo-library-model.ts`; `attachFilename()` in the worker service; `setPaneWidth()` and `noteSearchTarget()` in `actions.ts`; key `evoAnnasKey` in `src/utils/credentials.ts`; settings in `evo-section.ts`; `registerAttachFromWebViewer()` in `src/main.ts` | Requested: both ways (with and without the key) are in, to see which works and drop the other. Only libraries on Zotero's storage (groups, or the personal library without WebDAV) whose key may write. The web viewer is reached through its `<webview>` element (`executeJavaScript`, `getURL`), its header through `addAction`, the pane width through `setDimension` of the tab group (else `flex-grow`): none of it is public API. Only PDF, EPUB and DjVu files are accepted (by their first bytes). |
| The reader view's header is hidden while the note strip is shown (PDF, snapshot); its buttons appear, smaller, in the strip's head | `applyHeader()`, `headerActions()`, `listenForActions()` in `src/ui/reader/chrome.ts`; type `NoteStripAction`, field `actions` of `ReaderNoteStrip` and the `noteStripAction` event in `src/types/zotero-reader.d.ts` | Requested. The buttons are read from the header itself (any button, also ones other code adds; their icons as Obsidian drew them) and a click in the strip clicks the real one, at the place clicked (menus open there). Hiding the strip from there brings the header back. On a phone the header stays. |
| Full-text search (beta.8): a tab (button in the library browser's and collection tabs' toolbars, command "Search the full text of Zotero documents") that searches the text of the documents in chosen libraries and collections (the one it was opened from preselected; more added from a searchable list, removed by their ×; sub-collections switch), with "match case" and "whole words". Results are snippets (five lines, the match in grey in the middle, the lines around fading), grouped by item, tag or not at all and ordered by relevance, title, date added or year, either way; outside item grouping each snippet is labelled "Lastname - year - shorttitle". A click opens the document with the reader's find bar set to the query (on its page when the text has page breaks). Settings `evoZoteroDataDir`, `evoFulltextLayout`, `evoFulltextMatchCase`, `evoFulltextWholeWords` | `src/ui/evo-library/FulltextSearch.tsx`, `fulltext-engine.ts`, `EvoFulltextView` in `views.tsx`, `openFulltextSearch()` in `actions.ts`; `src/fulltext/worker.ts` (its own worker); `src/utils/evo-fulltext.ts` (the rules, tested); the `fulltextWorkerPlugin` in `esbuild.config.mjs`; dependency `@sqlite.org/sqlite-wasm` (exact version); `personalLibraryID()` in `src/services/library-cache.ts`; `shortTitle`/`firstLastName` on the table rows (worker) | Requested. See "Full-text search" below for how it reads Zotero's files. Desktop only. |
| Library browser, beta.8: collections renamed (right-click → Rename…, a field in place; Enter, Escape) and moved by dragging: onto the middle of a collection into it, onto the upper or lower edge of one beside it (at that level, at that place), onto a library to its top level; not into itself or another library | `src/ui/evo-library/collection-edits.ts` (new), `CollectionPane.tsx`; `collectionInfo()` and `collectionWritten()` in the worker service; `collectionParents()`, `isInside()` in `evo-library-model.ts` | Requested. ZotFlow's sync only downloads collections, so these edits are sent to Zotero's web API (PATCH with `If-Unmodified-Since-Version`), written into the local row at once, and a quiet sync follows; a 412 (changed elsewhere) starts a sync and asks to try again. |
| Library browser, beta.8: first-level collections start where their library does, sub-levels one step in; setting `evoCollectionIndent` (off: no indenting). A sort button in the toolbars (any column, also hidden ones, either way). In the item pane: each author's name opens their note (`openLinkText`, as `[[Name]]` would; Ctrl/Cmd: new tab), and the item's collections are listed (library icon) under the publication — a click shows the collection with the item selected. The annotation browser orders items either way (`descending` in `evoAnnotationLayout`) | `CollectionPane.tsx`, `showSortMenu()` in `menus.ts`, `setSort()`/`selectKey()` in `useItems.ts`, `PersonLink` and the collections in `ItemDetails.tsx` (item `collections` from `itemDetails()`), `reveal()` of the browser (`BrowserControl`, `revealInLibrary()` in `actions.ts`), `groupAnnotations()` | Requested. |
| Saving files from the web viewer, beta.8: the web viewer pane is sized after it is laid out (it had no width yet when beta.7 tried); a file name template that fails or renders nothing says so (the default is used); new default `lastname_year_two-words`, stored old default replaced (`PREVIOUS_ATTACH_FILENAMES`, `evo-upgrade.ts`). New: "New item from this page's ISBN, in …": the ISBNs on the page (valid check digit, whole words), looked up at Open Library, else Google Books, a book item created in the library or collection shown last in a library tab, the page's file saved to it | `setPaneWidth()` in `actions.ts`; `attachFilenameFor()` in the worker service; `src/utils/evo-isbn.ts` (new, tested); `saveAsNewItem()`, `lookupIsbn()`, `createBookItem()` in `attach-file.ts`; `publishScope()`/`lastScope()` in `selection.ts` | Requested. The ISBN lookup calls Open Library and Google Books: unlike the rest of ZotFlow (AGENTS.md: network only for Zotero and WebDAV), and only when this menu entry is used. The file is got before the item is created, so a failed download creates nothing. |
| Reader, beta.8: the strip's button row shows only the fork's three toggles (not Obsidian's own buttons — more options, bookmark — nor "Open source note"); a right-click on the strip's title gives a menu with "Open source note" and "Open in library"; the authors' names open their notes; the page filter (below) is kept for every reader (`readerPdfFilter`) | `showTitleMenu()` and the `data-zf-evo-chrome` mark in `src/ui/reader/chrome.ts`; `authorList` of the banner (`itemBanner()`); `pdfFilter` in `ReaderNoteStrip` | Requested. |
| Opening a document at a search: a navigation with `evoFind` (`{ query, caseSensitive, entireWord }`) opens the reader's find bar with it, also when the document was closed | `finishPendingNavigation()` in `src/ui/reader/view.ts`; the reader's adapter (below) | For the full-text search. |
| Quiet syncs: an optional `quiet` flag from `startSync()` down to `SyncService.startSync()` suppresses the "Sync completed successfully!" notice | `src/ui/start-sync.ts`, `src/bridge/index.ts`, `src/worker/worker.ts`, `src/worker/tasks/manager.ts`, `src/worker/tasks/impl/sync-task.ts`, `src/worker/services/sync.ts` (one parameter each) | Automatic syncs run often; only their failures are reported. |

| Hooks for other plugins (beta.9): every change to what a collection holds — items added or taken out (top-level, not trashed; a trash counts as taken out), the collection itself created, renamed, moved, trashed or deleted — is told to other plugins (kanban-evo) as the workspace event `zotflow-evo:collections-changed` and through `app.plugins.plugins["zotflow-evo"].api.onCollectionsChanged()`. See "Hooks for other plugins" | `src/worker/services/evo-collection-watch.ts` (new: Dexie hooks on `items` and `collections`, gathered for 250 ms); started in `src/worker/worker.ts`; the `collectionsChanged` event and `CollectionChange` in `src/services/event-hub.ts`; `src/services/evo-api.ts` (new); `registerEvoApi()` in `src/main.ts` | Requested for kanban-evo's per-board collection inbox. On the database itself, so sync, edits here and collection writes all count. |
| Annotation strip tab (beta.9): the reader's note strip alone in a tab (command "Open annotation strip"), for the item of the line the cursor is on in another pane: the first link on that line to a source note, else the note itself if it is a source note; a line without one leaves it as it is. It shows the annotations of the item's first attachment (the one a double click opens, else the first of the best kind), PDF or snapshot. Same entries, editing, colours, drags and notes under an entry as beside a PDF; in the head only the colour filters and the highlights button. The page number (or Ctrl/Cmd+click) opens the place in a reader; the title's right-click menu opens the source note, the reader, the item in the library. See "Annotation strip tab" | `src/ui/evo-strip/strip-view.ts` (new: `EvoStripView`, a `ZoteroReaderView` with `evoStripOnly()`), `src/ui/evo-strip/follow.ts` (new: an editor update listener and `active-leaf-change`), `src/utils/evo-line-links.ts` (new). Hooks in `src/ui/reader/view.ts`: `evoStripOnly()`, `evoReaderOpened()`, `evoCloseDocument()`, no single-instance guard, no reading position saved, no source note refresh for it; `stripOnlyChromeOptions()`, `connectStripOnly()`, `showMenuOverFrame()` in `chrome.ts`; `stripOnly` and `noteStripOpen` in `src/types/zotero-reader.d.ts`; `registerEvoStrip()` in `src/main.ts` | Requested. The reader's own strip is reused, so its features need not be built twice; the document is loaded but out of sight. |
| Annotation edits reach the other views of the same attachment (beta.9): a reader or the strip tab that saves or deletes an annotation raises `annotationChanged`; the other views of that attachment read it again | `evoTellOthers()` in `src/ui/reader/view.ts` | So a reader and the strip tab showing the same file stay in step. |
| Library browser, beta.9: new collections (right-click on a library → "New collection…", on a collection → "New sub-collection…": a field in place, Enter creates it and shows it, Escape gives up), "Move collection to trash" (with the collections inside it, as Zotero does; its items stay), a Trash under each library (its trashed items, right-click → "Restore to library"; Delete does nothing there; opened, its trashed collections, right-click → "Restore to library", which brings back what is inside and what it is in). A collection inside a trashed one is not listed. Shift+drop of items on a collection moves them there from the collection shown | `createCollection()`, `trashCollection()`, `restoreCollection()` (Zotero's multi-object write) in `collection-edits.ts`; `collectionsWritten()`, `collectionFamily()`, `restoreItems()`, the trash scope (`EvoScope.trash`) and `trashedCollections` in `src/worker/services/evo-library.ts`; `moveItemsToCollection()`, `restoreItems()`, `DraggedItems.fromCollection` in `actions.ts`; `CollectionPane.tsx`, `LibraryBrowser.tsx`, `menus.ts` | Requested ("what else?" 1, 2, 3, 6). Permanent deletion is left out. |
| Library browser, beta.9: sorting by the attachment column puts items without a file first when descending (not always last); toggles that are on (match case, whole words, sub-collections, item pane) have a held-down background and a ring, not only a colour | `sortRows()` in `src/utils/evo-library-model.ts`; `.zotflow-evo-tool.is-on` in `styles.css` | Requested. |
| Item pane, beta.9: right-click on a PDF or EPUB → "Rename file from template": its `filename` becomes the file name template's result (extension kept; the title too where it was the old file name), as Zotero renames a file; every Zotero client renames its copy when it syncs the new name. Only files stored in Zotero | `renameAttachmentFile()` and `attachmentRename()` (`src/worker/services/evo-library.ts`, `src/utils/evo-library-model.ts`); `renameAttachmentFile()` in `actions.ts`; the menu in `ItemDetails.tsx` | Requested ("what else?" 9). Zotero's sync renames the local file when `filename` changes (`syncLocal.js`), and a WebDAV ZIP with one file is renamed on unpacking (`storageLocal.js`). |
| Full-text search, beta.9: no fading at the snippets' edges (the match's lines are scrolled to by whole lines); "N more in this document" is a row of its own in the accent colour | `SnippetView`, `HitView` in `FulltextSearch.tsx`; `styles.css` | Requested. |
| Reader, beta.9: the strip mirrors only the fork's toggles at last (beta.8 marked them but did not filter: the bookmark, more options and "Open source note" buttons were still in the strip); the title's menu closes on the first click outside it, also in the reader (a cover under the menu takes that click) | `headerActions()`, `showMenuOverFrame()` in `chrome.ts`; `.zotflow-evo-menu-cover` in `styles.css` | Fixes. |
| Groundwork, beta.9: the schema generator also writes the fields and creator types of each item type and Zotero's CSL-JSON mapping, for making an item from a DOI later. Nothing uses it yet | `scripts/generate-zotero-item-schema.js`; `src/types/zotero-csl-schema.ts` (generated) | Adding items by DOI, ISBN or URL was set aside: Zotero's own tools do it. |
| The full-text worker is stopped when the plugin unloads (beta.8 imported the stop but did not register it) | `registerEvoLibrary()` in `views.tsx` | Fix. |
| Library, beta.10: a collection tab has the annotation count column (added to a column choice stored untouched since beta.9) and the item pane, beside the table or under it when the tab is narrower than 620 px (a container query), with a button to hide it (`evoCollectionDetailsShown`); the item pane's annotations have the colour filter (dots, several at once; double-click clears), in the library browser, the item tab, the collection tab and the strip tab alike | `CollectionTab.tsx`; `ColorSwatches`, `useColorFilter` in `parts.tsx` (also used by the annotation browser); `ItemDetails.tsx`; `upgradeEvoSettings()`; `styles.css` | Requested. |
| Annotation strip tab, beta.10: the setting "Annotation strip tab" chooses between the reader's note strip and the library's item pane (`evoStripTabMode`, default `item-pane`). Open strip tabs are turned into the chosen kind | `EvoStripPaneView` in `src/ui/evo-strip/pane-view.tsx`; `openStripTab()`, `applyStripTabMode()` in `follow.ts`; `evo-section.ts` | Requested: as quick as the item pane, without editing. |
| Page filter, beta.10: kept per PDF (`readerPdfFilters`, keyed `libraryID:key` or `vault:path`), no longer one for all; the old `readerPdfFilter` is dropped. With none kept for a PDF, the reader uses one written into the PDF (Info key `ZotFlowEvoPageFilter`, JSON in KOReader's units) | `src/utils/evo-pdf-filter.ts`; `readerChromeOptions(filterKey)`, `connectNoteStrip(…, filterKey)` in `chrome.ts`; `view.ts`, `local-view.ts` | Requested ("store it per PDF", "inside the PDF metadata" for a KOReader plugin). |
| The reader's page number in the tab bar when the note strip is hidden (label, page / pages, tabular figures), from the reader's `pageInfo` event | `pageInfoEl` of `ReaderChromeControls` in `chrome.ts`; `.zotflow-evo-header-page` | Requested. |
| PDF editing, beta.10: the reader's editing menu (`pdfEditRequest`) is carried out here. The file is rewritten with pdf-lib: split (the page keeps the left part by its boxes; a copy of the page dictionary sharing content and resources shows the right part; page labels removed), straighten (one `cm` rotation around the centre of what is shown, at most ±5°, nothing stretched), remove the outline, write the page filter into Info. It is uploaded in place of the old file (`If-Match` the md5 this device knows; 412 says to sync first), kept as this device's copy (`evoEdited` in `db.files`, used until a sync brings the same md5), the annotations moved with their pages (by the middle of their first rect; turned with the page; split pages relabelled 1…n), and the reader opens again once a sync has the new md5 (90 s at most). Extracted pages become a new standalone PDF in the chosen collection, opened if asked. Only stored (not linked) PDFs in writable libraries with Zotero storage; not for PDFs in the vault | `src/ui/reader/pdf-edit.ts`; `src/utils/evo-pdf-rewrite.ts`, `src/utils/evo-pdf-geometry.ts` (tests in `tests/unit/evo-pdf-rewrite.test.ts`); `uploadFileBytes()`, `createStandaloneAttachment()` in `attach-file.ts`; `putEditedFile()` in `worker/services/attachment.ts`; `remapAnnotations()` in `worker/services/evo-library.ts`; `evoListCollections` in `bridge.ts`; `evoReload()` in `view.ts`. Dependency: `pdf-lib` 1.17.1 | Requested. |
| OCR (beta.11), from the editing menu: Tesseract.js 7 inside the plugin — its worker, its WebAssembly core (SIMD, LSTM only) and the English, German and French models ("best int", about 5 MB), embedded base64 by the esbuild plugin `ocrResourcePlugin` (`virtual:ocr-resources`); main.js goes from about 12 to 21 MB. More languages are downloaded in the settings (OCR, Languages: Tesseract codes) from jsDelivr (`@tesseract.js-data/<code>@1.0.0`, 1–3 MB each) into the plugin's folder (`ocr/`). Pages that draw 40 or more characters of text are born digital and left alone; on the others an earlier OCR layer (text in render mode 3, in the page or in form XObjects it draws, as OCRmyPDF writes it) is taken out, and the page is drawn with Obsidian's own pdf.js at 300 dpi in grey, recognized (up to 3 workers), and Tesseract's text-only PDF page laid over it as a form XObject (OCRmyPDF's "sandwich": Tesseract's glyphless font and Unicode map; mapped through the viewport, so /Rotate pages work). OCR ran first in beta.11; since beta.12 it runs after split and straighten (see below). A notice counts the pages and has Cancel (nothing is changed then). Tesseract.js 7 takes a model's bytes as the language's name (a bug), so each worker gets a script in front that answers its model downloads from blob URLs. The languages chosen last are kept (`evoOcrLanguages`) | `src/ui/reader/evo-ocr.ts`, `src/ui/reader/evo-ocr-languages.ts`; `src/utils/evo-pdf-content.ts` (content streams: drawn vs invisible text), `src/utils/evo-pdf-ocr-layer.ts`; `ocr` in `rewritePdf()`, `ocrCandidates()`; `progress()` in `notification-service.ts`; parent APIs `evoOcrLanguages`, `evoOpenOcrSettings` in `bridge.ts`; settings in `evo-section.ts`; tests `evo-pdf-ocr.test.ts`, `evo-pdf-edit.test.ts`. Dependencies: `tesseract.js` 7.0.0 (Apache-2.0, with `tesseract.js-core`), `@tesseract.js-data/{eng,deu,fra}` 1.0.0 (dev; the models are Tesseract's, Apache-2.0) | Requested: "OCR … bundled in the plugin", "any existing text layer is deleted" — taken as the invisible OCR layer; visible text of born-digital pages is never removed. |
| PDF editing, beta.12: each step a pass of its own, in this order — split; straighten, measured here after the split (each half of a spread its own angle; `utils/evo-deskew.ts`, moved from the reader, drawn with Obsidian's pdf.js, `evo-pdf-render.ts`, `evo-pdf-measure.ts`); OCR on the finished pages (each half only its own text); then page numbers (`/PageLabels`: ranges from a page, decimal or lower-case roman, a first number) and the outline (levels, Prev/Next/Count; an empty list removes it) and the page filter. Annotations go through every stage's page plans and get the new file's labels (`readPageLabels()`). A turned box keeps its size and moves with its middle (turning its corners only grew it). Extracted pages come from the finished file (with OCR text) | `pdf-edit.ts`; `utils/evo-pdf-labels.ts`; `remapAnnotations(…, stages, labels)` in `worker/services/evo-library.ts`; `turnRect` in `evo-pdf-geometry.ts`; tests `evo-pdf-labels.test.ts`, `evo-pdf-edit.test.ts`, `evo-deskew.test.ts` | Requested: "split even before straighten then OCR"; page ranges and outline editors. |
| Revert (beta.12): before an edit replaces the file, the file as it was is uploaded as an attachment beside the PDF (same parent; standalone for a standalone PDF), straight into the trash (`deleted`), tagged `zotflow-evo-backup`, its note saying what the edit did and holding, as JSON in a `<pre>`, the edit's page plans. "Revert" lists these copies (newest first; one not synced here cannot be chosen) and puts one back: its file uploaded in place (If-Match), the annotations moved back through the inverse plans of every edit from the newest back to it (`invertPlans`), relabelled from the restored file, and the copies used up deleted for good. Writing only the page filter keeps no copy | `utils/evo-pdf-backup.ts`; `createAttachmentWithFile()` in `attach-file.ts`; `pdfBackups()`, `deleteForever()` in `worker/services/evo-library.ts`; `revert()` in `pdf-edit.ts`; parent API `evoPdfBackups` | Requested ("revert and trash"); the original keys stay, so links to the PDF and its annotations keep working. Zotero desktop empties its trash after 30 days by default; the copies count against Zotero storage until then. |
| Item pane, beta.12: a journal article's publication line reads as Chicago author-date ("Journal 12 (3): 45–67"); an item without a year says "no year" in grey; under the abstract a row of its own with an edit button (shown on hover); editing opens a table (citation key, item type, every field with a value, "+" for the type's other fields) and makes the abstract editable; it stays open while the selection moves. Fields are local edits (they sync); a new item type goes to Zotero's API as the whole item (PUT, If-Unmodified-Since-Version; only when synced): fields move to the new type's field for the same base field, creators of a type it does not take become its main type or contributor, and fields that would be lost are named first. Creators are not edited | `ItemEditor.tsx` (`ItemEditor`, `AbstractEditor`; its styles in an adopted sheet, so they work in the reader's frames too), `item-edits.ts`, `utils/evo-item-type.ts`, `publicationLine()` in `evo-library-model.ts`, `setItemFields()` in the worker, `ItemDetails.tsx`; tests `evo-round9.test.ts` | Requested. Creators were left out: their names need parsing rules first (asked in round 07). |
| The same editor in the note strip (beta.12): `evoMountItemEditor` draws `ItemEditor` with the abstract into a container the strip's head gives (loaded when first opened) | `bridge.ts` | Requested. |
| Settings, beta.12: no "ZotFlow Evo" page; the fork's groups sit with upstream's (Sync: automatic sync; Source Notes: links to source notes, dragging into notes and its tables; Reader: note strip, note strip appearance, OCR; a Library page: library browser, item display, authors). Upstream's General page is gone (its source notes and reader pages stand on their own). New: note strip appearance (quotation marks round highlights, highlight text strength, space between entries) and authors (folder and template for new author notes: {{title}}, {{date}}, {{time}} filled in; Templater's syntax left to it) | `settings.ts`, `groups()` in `evo-section.ts`; `ui/evo-person.ts`; test `evo-settings-layout.test.ts` | Requested ("leave the separation"). |
| Citation picker and library tree search: the item's year is searched (a four-digit word must match exactly), and `year:2005`, `year:1980-1990`, `year:2000-`, `-year:…` filter | `yearOfDate()`, `year` in `search-matcher.ts`; `search-query.ts`; `search.ts`, `tree-view.ts`; tests in `search-matcher.test.ts` | Requested. |
| Show a file in the system's file manager (beta.13): "Show file in Explorer" (Finder, the file manager) in the menu of a library row with a file and of a file in the item pane (desktop). A linked file is found by its path (`attachments:` against the base folder for linked files); a stored file in Zotero's storage folder (the "Zotero storage" path, else `storage` in Zotero's data folder). A file only in ZotFlow's cache is not a file on disk: that is said instead | `ui/evo-library/reveal-file.ts` (`attachmentPathCandidates()`, `revealItemFile()`); `menus.ts`, `ItemDetails.tsx`; tests `evo-round10.test.ts` | Requested ("Open file in Explorer"). Electron's `shell.showItemInFolder`. |
| Item pane, beta.13: a linked file is said in the pane itself (under the files), not only when it is opened — so the pane kind of strip tab shows it too; the note-strip kind says it instead of "No file". The outline button in the pane's button row (saved, `evoItemPaneOutline`; every pane follows it) puts the PDF's outline among the annotations: a heading before the first annotation at or below where it points (the page, and its height for /XYZ and /FitH destinations); only headings with annotations in their part (to the next heading of the same or a higher level), so the list stays the annotations under their chapters; a click opens the PDF at the heading's page. The outline is read with Obsidian's pdf.js from the file as it is on this device (cache, Zotero's storage folder, a linked file) — no download for it; otherwise the pane says so | `ItemDetails.tsx`; `ui/evo-library/item-outline.ts`; `utils/evo-outline-list.ts`; `localFile()` in `worker/services/attachment.ts`; `stripAttachment()` in `evo-strip/strip-view.ts`; tests `evo-round10.test.ts` | Requested. Empty parts are left out by choice; the whole outline would bury the annotations of a long book. |
| Reader popups (beta.13): the plugin's setting "Highlight / underline switch" (Reader page, "Reader popups"; off by default) is sent with the strip's appearance (`toolToggle`). Minimal's focus mode: the page number in the view header fades with the header's title and buttons | `noteStripSettings()` in `chrome.ts`; `styles.css` (`.zotflow-evo-header-page`) | Requested. |
| Source notes as a lasting copy (beta.15, the default template): every field with a value as a property under Zotero's name; creators by role (`authors`, `editors`, `bookAuthors`, …) as links to person notes, without repeats; year, collections, tags, the number of annotations, `pdf` (opens it in ZotFlow) and `zotero` links. "# Annotations" as a list, each tagged by kind and colour (`#hl/yellow`, `#ul/red`, `#note/…`, `#img/…`, `#ink/…`; the colours' names set under Source Notes, "Annotation tags in source notes") for List Callouts Improved's tag callouts; text, page and block ID on the first line, the comment as nested items (its lists kept, Zotero tags on its first line). The PDF's outline as H2… headings between them (parts with annotations only). An annotation gone from Zotero stays where it was, struck through with the day it went; its image is kept too (no longer deleted on removal). A hidden `%% zotflow-data %%` block at the end: one JSON line per annotation (position, Zotero's text and comment, dates; `%` escaped) and the outlines read (by attachment and md5, so a device without the PDF writes the same headings). Comments are no longer editable in the note (the strip and reader edit them); child notes still are. Properties of the old default template (`creators`, `publication`, `doi`) and fields an item no longer has are dropped on update; other properties stay. Changing the template re-renders nothing: "Force update all library source notes" switches the notes over | `utils/evo-source-note.ts`; `evoNoteContext()` and the default template in `worker/services/library-template.ts` (existing note text passed from `library-note.ts`); `evoPdfOutline` in `bridge/parent-host.ts`; `removed-items.ts`, `annotation.ts` (images kept); tests `evo-source-note.test.ts`, `library-template.test.ts` | Requested (list format, tags, outline headings, removed struck through in place, a backup). |
| Item editor, beta.15: creators, one field each with a role menu, × to remove, "+ Add a creator". Read by `parseCreatorName()`: the last word is the last name with the particles before it (van, von, de, der, …; capitalised ones too while a first name is left), a comma splits by hand ("García Márquez, Gabriel"), Jr./Sr./II–IV kept with the first name, `{…}` or a name that was one field stays one field; shown in natural order where that reads back the same, else "Last, First". The citation key has a button that makes it again from the data as it is (Better BibTeX's default `auth.lower + shorttitle(3,3) + year`, a, b, … when another item has it) | `utils/evo-names.ts`, `utils/evo-citekey.ts`; `setItemCreators()`, `suggestCitationKey()` in `worker/services/evo-library.ts`; `ItemEditor.tsx`; tests `evo-names-citekey.test.ts` | Requested; library standards (RDA F.11) file particles by the name's language, which a string does not tell. |
| Item pane outline, beta.15: every heading (also without annotations, and after the last one), with its page (the PDF's label, else its number) subdued in tabular figures; headings at weight 500 | `interleaveOutline(…, { all })` in `utils/evo-outline-list.ts`; labels in `item-outline.ts`; `ItemDetails.tsx`, `styles.css` | Requested. |
| A library table in a note (beta.15): a `zotflow-items` code block shows the middle table of the collection browser — `collection: <libraryID>/<key>` (and `subcollections: true`), or `author:` for the items a person is a creator of in any role and any library, by the given name or the note's own (for a person template). Select, Shift/Ctrl+click, arrows, double click, right-click menu, Delete (remove or trash; a person's rows by their library), drag, columns and sorting shared with the collection tabs. Commands "Insert library table: a collection" (picker) and "…: this person's items" | `ui/evo-library/items-block.tsx`; the `creator` scope in `listItems()` (search index `searchCreators`, case- and Unicode-form-insensitive); `useRowEditing` trashes by library | Requested. |
| Author notes, beta.15: a template with Templater commands (`<% %>`) makes the note through Templater (`create_new_note_from_template`, the filled template as its text), so they run, with `tp.file.title` the person's name | `createWithTemplater()` in `ui/evo-person.ts` | Requested. |
| Linked files open (beta.15): the fork's block from beta.7 is gone; upstream reads them on desktop (`attachments:` paths against the base folder under General). On a phone or tablet the item pane and the strip tab say they open on desktop only. Kinds by content type (`isLinkedFile()` for the mark); PDF editing and renaming stay off for them | `utils/viewer.ts`, `evo-library-model.ts`, `ItemDetails.tsx`, `evo-browser.ts`, `strip-view.ts`; `evoPdfEditBlocked` in `bridge.ts` | Requested ("yes"). |
| Group shared folders (beta.15), the Zotero plugin Group Linked Files done here: a group's stored files are in a shared folder, the file name the link — a folder on this computer (desktop) or a WebDAV server (HU-Box's by default; also on mobile). Read: Zotero's storage folder first (the plugin keeps its WebDAV downloads there), then the folder (both Unicode forms of the name) or the server (Basic login, the password in SecretStorage as `evo-folder-<id>`; kept in the cache afterwards by file name), never Zotero's file storage. New files saved to an item of such a group (web viewer, Anna's Archive) get the group's scheme (default `{authors}_{year}`, umlauts as ae…, lowercase; a, b, … then (2) for names in use in the folder or by the group's attachments) and are written without overwriting (`wx`, `If-None-Match: *`); the attachment item is made without uploading. PDF editing, extracting into the group and renaming are off. Settings: Sync, "Group shared folders" (group, where, login, scheme with a preview, Test) | `utils/evo-shared-folder.ts`, `ui/evo-library/shared-folder.ts`, `readSharedFile()`/`listSharedFolder()`/`localFile()` in `worker/services/attachment.ts`, `uploadAttachment()` in `attach-file.ts`, `settings/sections/evo-shared-folders.ts`, `utils/credentials.ts`; tests `evo-shared-folder.test.ts`, `attachment.test.ts` | Requested ("port"); "Link matching files" and the status check of the Zotero plugin are not ported. |
| Book sections (beta.16): right-click an outline heading in the item pane or the note strip, "Create book section…", or the reader's command "Create book section from the chapter being read" (the heading of the page read, among the shallowest level with more than one heading). A panel at the heading (no modal: clicking and scrolling elsewhere leave it; Escape or Cancel close it; moved by its head) takes the title (the heading's), the authors (the book's, "First Last; …") and the pages as the PDF numbers them (from the heading's page to the page before the next heading of its level or higher; typed labels are matched to pages, the PDF pages and the annotations that go along shown under it). Made with Zotero's API: a book section item with every field a book section has from the book (not its DOI, citation key, abstract or Extra), the book's title as book title, its tags and collections; the book's authors as book authors unless they are the section's authors, editors and translators as they were; a PDF of the pages, keeping their labels, attached and named like any file saved here (a group's shared folder gets it under its scheme); the annotations on those pages copied to it (their places on the new pages, text, comment, colour, tags). Setting (Reader, "Book sections"): remove them from the book's PDF, on by default (only those Zotero took); a sync brings it all | `utils/evo-book-section.ts`, `ui/evo-library/book-section.ts`, `ui/reader/book-section-command.ts`; `sectionAnnotations()` in `worker/services/evo-library.ts`; `createItems()`, `uploadAttachmentWithKey()` in `attach-file.ts`; `writeLabelRuns()` in `evo-pdf-labels.ts`; `evoHeadingMenu`/`evoSectionContext` in `view.ts` and `bridge.ts`; tests `evo-book-section.test.ts`, `evo-book-section-create.test.ts` | Requested. The book's source note shows annotations taken off it as removed (struck through, kept as a backup), as for any removed annotation. |
| Item pane outline, beta.16: shown also for an item without annotations (all headings); a fold arrow before a heading with something under it (to the next heading of its level), and above the outline a button that folds or unfolds them all (folds kept per PDF while Obsidian runs); the outline button has no "on" background and shows only while the pointer is over the pane, its icon telling the state (list / list-tree) | `foldOutline()`, `foldableHeadings()` in `utils/evo-outline-list.ts`; `ItemDetails.tsx`; `styles.css` | Requested ("it seems you skipped some of this"). |
| Beta.16 fixes and details: the library table in a note keeps its right-click to itself (Obsidian's note menu opened over the table's; text fields keep the note's menu); "Show file in …" finds a shared-folder group's files (the folder, both Unicode forms, then Zotero's storage; for WebDAV groups Zotero's storage only); the Anna's Archive pane opens 400 px wide, and the full-text search from a browser's button opens in a 400 px pane to its right (reused; from the command still in a tab); after a PDF edit the reader opens the new file at once from the copy kept here (it counts as the file while the item still has the md5 it replaced; the sync that brings the new md5 runs in the background) instead of waiting up to 90 s for that sync; a back arrow under the page number in the view's header (strip hidden; the reader has its own beside the strip) while the reader can go back | `items-block.tsx`; `reveal-file.ts`; `openBookSearch()`, `openFulltextSearch()` in `actions.ts`; `putEditedFile(…, replaces)`, `editedCopy()` in `worker/services/attachment.ts`, `reopen()` in `pdf-edit.ts`; `placeBack()` in `chrome.ts`, `evoNavigateBack` in `bridge.ts`; tests `attachment.test.ts`, `evo-round10.test.ts` | Requested. |
| Full-text search, beta.16 (items missing from the results): the copies of `zotero.sqlite` and `fulltext.sqlite` are brought up to date with their write-ahead logs (Zotero keeps both in WAL mode and writes changes back into the files only now and then; recent items and recently indexed documents were missing, and a copy taken during a partial write-back could miss others); the query is put in the form Zotero builds its index in (`normalizeForSearch()`: "ß" as "ss", ligatures taken apart, accents off — a query with "ß" found nothing), and the text is checked in that form too (a PDF's "ﬁ" ligature made the check drop documents the index had found); without "match case" a document the index finds is listed even when the check does not find the words ("In Zotero's index; …"); a line says how many documents of the chosen collections have no entry in Zotero's index (not indexed yet, no text, or the file not on that computer) | `utils/sqlite-wal.ts` (WAL frames: salts and running checksums, up to the last commit), `src/fulltext/worker.ts` (`coverage()`), `fulltext-engine.ts`, `utils/evo-fulltext.ts`, `FulltextSearch.tsx`; tests `sqlite-wal.test.ts` (real WAL files from Node's SQLite), `evo-fulltext.test.ts` | Requested ("quite broken"). |
| Numbered footnotes, beta.17 (setting "Numbered footnotes", Citation page; on by default): every footnote of a note is `[^n]`, numbered by first reference; an edit that touches a marker or a heading is followed, in the same transaction (one undo step), by the changes that renumber them and put each part's definitions in number order at its end (a part ends before the next heading of a chosen level or higher, default `###`). Not while a marker is being written (the cursor in `[^…`) or composed (dead key): then when the cursor has left it; nor on undo, redo, a reload from disk, or in a ZotFlow source note. A reference deleted (whole, cut, or character by character) takes its definition along; a definition left without a reference otherwise stays, numbered past the last; a reference without one gets an empty one; code, inline code, `%%` comments, math and the frontmatter are left alone. Leaving a note edited here puts it in order too. Live Preview: references as a raised `[n]`, tooltip the note, click to the note; the notes smaller, a short rule above each part's block, the number hanging (click: back to the text); the source where the cursor is. Beta.20 (after beta.17's per-piece brackets, beta.18's own element and beta.19's own popover): a reference stays Obsidian's text of `[^1]`, which Obsidian styles in pieces (`span.cm-footref`, small and raised by its app.css) and hovers for its footnote popover, where the note can be read and written; only the `^` is hidden (a mark inside Obsidian's piece, `display: none`), and from `EditorView.outerDecorations` (marks there wrap all regular decorations; regular ones of higher precedence are the inner ones) a mark colours the marker and a second, from the character before it, keeps it on that character's line (`white-space: nowrap`). Click: to the note. The display has the highest precedence, so the notes' number widgets win over Obsidian's decorations of footnote lines; their hanging indent is `!important` (a theme's line padding put the number out of view). Copy and cut keep the definitions of what was copied; pasting it into a note gives the footnotes labels of their own and brings the definitions. Commands "Insert footnote" and "Renumber footnotes" | `utils/evo-footnotes.ts` (the rules: scan, normalize, clusters, paste), `ui/editor/evo-footnotes.ts` (the filter, display, clipboard, commands, reading-view post-processor), `registerEvoFootnotes()` in `main.ts`; settings `evoFootnotes`, `evoFootnoteLevel` in `settings/types.ts`, `evo-section.ts`, `settings.ts`; `styles.css`; tests `evo-footnotes.test.ts` (with a 2000-note random search), `evo-footnotes-editor.test.ts` | Requested: write papers with numbered footnotes in Obsidian. |
| Citation footnotes, beta.17: with numbered footnotes on, the footnote citation format inserts `[^n]` with the definition `[^n]: @citekey, pages` (pages from the annotations); right after a citation footnote the work is added to it (`@a, 2; @b, 7`: several works in one note). Such a definition (works separated by `;`, words before a key, `p.`/`pp.`/`S.` dropped) is shown as its note rendered by citeproc-js in the note style chosen (default Chicago notes and bibliography, 18th ed.): the first note citing a work in full, later ones short; without a Short Title in Zotero the short form uses the main title before its subtitle. A key not in the library: the source, marked. Citekeys are looked up across the libraries (Zotero's citation key, else an item key) | `footnote()` in `services/citation-service.ts` (`evoCite`); `insertNumberedCitation()` in `ui/editor/citation-helper.ts`; `citation-suggest.ts` (hint); `evoRenderNotes()`, `citekeyIndex()`, `itemForCitekey()` in `worker/services/library-template.ts`; `renderNotes()` in `worker/csl/api.ts` and `worker/services/csl-render.ts`; `mainTitle()`; setting `evoFootnoteStyle`; tests `evo-footnote-notes.test.ts` (the bundled style through citeproc), `library-template.test.ts`, `citation-service.test.ts`, `citation-helper.test.ts` | Requested ("first mention should be full, others short"). Upstream's template footnotes still work with the setting off. |
| Citations in Pandoc's form and one way in, beta.22: a citation footnote's text is Pandoc's citation (`[^1]: [see @heims1991, pp. 23–25; @hayles1999, chap. 2]`): Pandoc's locator terms (written short, `p.`/`pp.` for one page or more; long forms, other terms and German abbreviations read), words before and after (the suffix with its separator, as CSL takes it), `-@key`; the bare form of beta.17–20 (`@key, 23`) is read still and written as Pandoc's when a work joins the note or by "Renumber footnotes". Shown as before (citeproc: full the first time, short after; the bundled 18th edition prints no "Ibid."), a note's first word capitalized as Pandoc does. The picker: Enter picks the work, then the page (or range, or another locator) typed after the trigger, shown in the same popup, and Enter inserts it (Enter alone: without a page; Escape: nothing, the trigger goes); the format is the default one from the settings (Footnote, Pandoc `[@key, p. 23]`, Citation key `@key [p. 23]`, Wikilink without a page), the modifier keys and their hints are gone. Its rows (and the item search's): two lines each, every row as high as the others — title; author (year), then the library icon and the collections' own names as the library's item pane shows them, cut off with "…", the whole paths on hover | `utils/evo-footnotes.ts` (`parseCluster`, `formatCluster`, `parseLocator`, `locatorTerm`, `pandocCitationChanges`), `ui/editor/citation-suggest.ts` (the page step), `ui/modals/zotero-item-suggest.ts` (rows), `services/citation-service.ts` (`CitationPlace`, `takesPlace`), `ui/editor/citation-helper.ts`, `evoRenderNotes()` (label, suffix, suppress-author), `renderNotes()` in `worker/csl/api.ts`, `citation-section.ts`, `styles.css`; tests `evo-footnotes.test.ts`, `citation-picker.test.ts` (Obsidian's `trigger()` in the test stub), `citation-service.test.ts`, `citation-helper.test.ts`, `library-template.test.ts`, `evo-footnote-notes.test.ts` | Requested: one standard format for the typesetting plugin, a picker with a page step and rows of one height. Drag-and-drop keeps its modifier keys (dropping is not the picker). |
| Picker groups and drop keys, beta.23: with nothing typed the picker (and the item search) lists "Open" first — the works whose PDFs are open in a Zotero reader tab (an attachment's parent item, a standalone attachment itself), the tab in front first (tabs shown before tabs behind others, each by when last active; tabs not loaded yet count) — then "Recently viewed" without them ("Recently added", "Best match": sentence case). The collections' names in its rows: the last name of each path (the worker writes them with a slash at the end, so beta.22 showed none); an item in no collection shows its library. Drops with a key held (a highlight or comment from the reader, an item from the sidebar tree or the library): Shift a numbered footnote at the drop with Pandoc's citation (a highlight's page in it), Alt the wikilink (an embed: Shift's before), Ctrl/Cmd a footnote, Ctrl/Cmd+Shift the citation key; inline Pandoc has no key now. Items from the library list with Shift: one footnote citing them all (`[^1]: [@a; @b]`, no page), joining a citation footnote right before the drop | `ui/modals/open-readers.ts`, `ui/reader/view-type.ts`, `getCitedItems()` in `worker/services/db-helper.ts`, `ui/modals/zotero-item-suggest.ts`, `resolveFormatFromModifiers()` and `insertNumberedCitation()` (`evoCites`) in `ui/editor/citation-helper.ts`, `handleSourceLinkDrop()` in `ui/editor/evo-link-drop.ts`, `evo-section.ts` (drop template's text); tests `open-readers.test.ts`, `db-helper.test.ts`, `citation-helper.test.ts`, `evo-link-drop.test.ts` | Requested. |
| Drops land at the pointer, beta.24: every ZotFlow drop (a highlight or comment from the reader, items from the library or the sidebar tree, the citation formats) went in where the cursor last was in the note: Obsidian fires `editor-drop` before it moves the cursor to the drop, and does not move it once a handler claimed the drop (its app.js). The drop's place is now taken from the pointer (`posAtCoords` on the note's CodeMirror view), and the cursor moved there first, as Obsidian does for its own drops | `ui/editor/drop-position.ts` (`takeDropPosition`), `handleEditorDrop()` in `ui/editor/citation-helper.ts`, `handleReaderDrop()` in `ui/editor/evo-drop.ts`, `handleSourceLinkDrop()` in `ui/editor/evo-link-drop.ts`; tests `citation-helper.test.ts`, `evo-link-drop.test.ts` | Bug report. |
| Browser connector, beta.25: the Zot Vitro Connector (`pad-mac/zot-vitro-connector`, a fork of the Zotero Connector, Firefox first) saves to ZotFlow instead of the Zotero app. With "Save from the browser" on (Sync page; desktop only) ZotFlow listens on `127.0.0.1:23121` (Zotero's is 23119) and answers the Connector's protocol: ping, the "save to" list (every library the API key may write, its collections; the pinned collections and the target chosen last listed on top), saveItems, saveAttachment (the PDF the browser fetched, with its cookies), saveSnapshot and saveSingleFile (a page without a translator), saveStandaloneAttachment (a PDF tab), updateSession (another collection or library, tags, a note), delaySync. The items come converted for Zotero's web API by the Connector itself (its `itemToAPIJSON`, under keys it makes); ZotFlow writes them with the web API, the files into Zotero's storage named by the file name template (or a group's shared folder), and syncs the library 1.5 s after the last change. A save goes to the library or collection shown last in a library tab, else the one chosen last in the popup; choosing one in the popup makes it the one shown. Moving a save to another library takes it out of the first and writes it again (files too). Only the Connector may talk to it: requests with a web page's origin, without the Connector's API header, or preflights are refused (403) | `connector/` (`protocol.ts`, `sessions.ts`, `handler.ts`, `http.ts`, `web-api.ts`, `server.ts`), `createAttachmentWithFile()` takes a content type; settings `evoConnector`, `evoConnectorTarget`; tests `evo-connector.test.ts` (real HTTP), `evo-connector-web-api.test.ts`; end to end with the built extension in Chromium: `scripts/vitro/e2e` in the connector repo | Asked: faster saving, pinned collections in the Connector, room for more. |
| Browser connector shown at once, snapshots, open-access PDFs, beta.26: what Zotero answers to each write from the connector (the items, a change from the popup, a file's attachment fetched again with its CSL-JSON) is stored in ZotFlow's database the way a sync's download stores it (`applyWrittenObjects`: `processBatch`, parents first; removals through `processDeletions`), so a save shows in the library browser about one web API round trip after the button is pressed, not after the next sync; the sync that follows finds the versions known. A file's bytes are kept here under the md5 that was uploaded (`putEditedFile`), so opening it needs no download. Files are made as Zotero makes them from the web: `imported_url` with the Connector's title and address ("Full Text PDF"), snapshots named from the address (`_getFileNameFromURL`) in UTF-8. HTML snapshots and finding an open-access PDF are the Connector's own code, asked for by the ping (Zotero's two preferences, settings "Take snapshots of web pages" and "Attach PDFs and other files", both on as in Zotero); ZotFlow answers `hasAttachmentResolvers`/`saveAttachmentFromResolver` with Zotero's resolver code ported (`getFileResolvers(item, ['oa', 'custom'], true)`, `downloadFirstAvailableFile`): Zotero's open-access service by the DOI (DOI field or Extra), at most six addresses, each tried once, forced to https, the file checked by its bytes, titled by version ("Full Text", "Accepted Version", "Submitted Version") | `connector/find-file.ts`, `connector/web-api.ts` (`show`, `refresh`, `keepFile`), `SyncService.applyWrittenObjects`/`applyWrittenDeletions`, `uploadAttachmentWithKey()` options (title, url, filename, charset; returns the md5); settings `evoConnectorFiles`, `evoConnectorSnapshots`; tests `connector-instant.test.ts` (real SyncService, fake server), `evo-connector-find-file.test.ts`, `evo-connector.test.ts`, `evo-connector-web-api.test.ts`; end to end in Chromium with the real open-access search | Asked: speed was the main reason; snapshots and open-access PDFs taken from the Zotero Connector. |
| Retrieving metadata for a dropped PDF, beta.30: files dropped from the system or from Obsidian's file explorer onto a collection (its row in the collection list, the items list showing it, or a collection tab; a library row or a library shown: no collection) are added there, as Zotero adds them; a PDF gets Zotero's "Retrieve Metadata for PDF", ported: the Document Worker's `getRecognizerData`, Zotero's recognizer service (`services.zotero.org/recognizer/recognize`), then in Zotero's order the arXiv ID (the "arXiv.org" search translator, completed from the DOI), the DOI ("DOI Content Negotiation": doi.org's Crossref Unixref, DataCite JSON or CSL-JSON, each read by a port of the import translator Zotero uses), the ISBN, else an item from the recognizer's answer. The new item goes in the collection, the PDF under it, named by the file name template and titled "PDF" (as Zotero renames and titles it); with no match (or no text in the PDF) the file stays on its own, titled by its name. Shift held at the drop skips the retrieval. Items are made for the web API with ports of `itemToAPIJSON` and of the framework's finishing of a search result, and stored at once as the connector's saves are (`WebApiConnector`). The metadata is retrieved before anything is created, so the file is uploaded once (Zotero imports it first and makes it a child after) | `ui/evo-library/file-drop.ts`; `utils/zotero-translate/` (`recognize.ts`, `search.ts`, `crossref-unixref.ts`, `datacite-json.ts`, `csl-json.ts`, `item-json.ts`, `xml.ts`, `zu.ts`, `arxiv-categories.ts`); drop targets in `CollectionPane.tsx`, `LibraryBrowser.tsx`, `CollectionTab.tsx`; `.is-file-drop` in `styles.css`; tests `evo-zotero-translate.test.ts` (the translators' own test cases, in `tests/fixtures/zotero-translators/`), `evo-file-drop.test.ts` | Requested ("drag and drop a pdf into a collection … the same metadata retrieval attempt zotero desktop is doing … if shift is held … skip that"); ported from Zotero rather than rebuilt. |
| Sync failures as a sign, beta.31: a sync that cannot finish (offline above all) no longer raises a notice per library. A red sign in the status bar (`refresh-cw-off`, its tooltip one line per library and why; a click syncs again) and a red dot on the library's row in the library browser show which libraries the last sync could not finish; a later sync covering a library clears it or sets it again. Offline, no notice at all (the sign shows it); a sync started by hand that fails otherwise says so once, as a short warning (no error that stays). Readers no longer read the attachment again after a sync that failed for their library, and never run two of those reads at once (one more run after it if syncs ended meanwhile) | `services/evo-sync-health.ts`; `SyncService.startSync` returns `errors`; `ITaskResult.errors`; `CollectionPane.tsx`; `refreshAfterSync()` in `ui/reader/view.ts`; `.zotflow-evo-sync-dot`, `.zotflow-evo-sync-health` in `styles.css`; tests `evo-sync-health.test.ts`, `sync-orchestration.test.ts` | Requested ("sync error red sign somewhere unobtrusive"); the refresh guard is a mitigation for the reported freeze, which was not reproduced. |
| Library drags with Ctrl/Cmd and Alt, beta.31: items dragged from the library into a note with Ctrl/Cmd held become readable links ("Kittler - 1980 - Autorschaft und Liebe" as the link's text: first creator(s), year, Zotero's short title or the title up to its subtitle; still the link to the source note); with Alt held, their bibliography entries as plain text in the citation style, one per line (Zotero's Edit → Copy Bibliography). The CSL setting "Default Style" is named "Citation style" | `ui/editor/evo-link-drop.ts` (`sourceLinkDropKind`), `readableLinkLabel()` / `shortTitleOf()` in `utils/evo-library-model.ts`, `LibraryTemplateService.renderBibliographyText()`, `csl-section.ts`; tests `evo-link-drop.test.ts` | Requested. |
| Go to page, beta.31: the page number in the reader view's header (strip hidden) is a button: clicked, a field for a page (a page label, else its number, as Zotero's page field takes it); Enter jumps, Escape leaves. Beside the strip the reader's own page number does the same. Command "Go to page in the reader" (no hotkey set) opens whichever is shown | `ReaderChromeControls.editPage()` in `ui/reader/chrome.ts`; `evoGoToPage` / `evoEditPage` in `bridge.ts` and the reader; `.zotflow-evo-page-input` in `styles.css` | Requested. |
| Note strip text size, beta.31: the strip's text and its head (authors, title, page numbers) follow a size of their own (Settings → Note strip appearance → Text size; the reset button: the editor's text size, which it then follows when it changes). The strip's lines grow with it (20 px at 13 px) | `noteStripFontSize()` in `chrome.ts`, `readerNoteStripFontSize`, `evo-section.ts`; reader: `StripHost.setFontSize()`, `LINE_HEIGHT` / `lineHeightFor()` in `strip-layout.mjs` | Requested; default the editor's size as asked. |
| Library without the accent, beta.31: the current collection, the toolbar buttons when on (a subdued filled state, no ring) and the selected row use Obsidian's neutral hover/active colours; an author name on hover takes the link hover colour (`--link-color-hover`, as Style Settings sets it); the pane splitter and column resizers a neutral line | `styles.css` (`.zotflow-evo-coll.is-current`, `.zotflow-evo-tool.is-on`, `.zotflow-evo-tr.is-selected`, `.zotflow-evo-person:hover`, `.zotflow-evo-split`, `.zotflow-evo-th-resize`) | Requested. |
| API key kept, beta.32: an empty value no longer deletes a stored credential unless this session read or saved one for it (a read from Obsidian's keychain that failed or came back empty at startup used to be written back as "", deleting the key; the library then showed as empty). The trash button clears the key on purpose. After startup the key is read again once if it is missing; when it still cannot be read while libraries are set up, a warning says to enter it again and the Sync settings say so too | `keepSecret()` / `forgetCredential()` / `recoverCredentials()` in `utils/credentials.ts`; `services/evo-key-recovery.ts`; `sync-section.ts`; tests `evo-credentials.test.ts` | Reported ("my api key is not there"); the empty write-back is the cause found in the code, not one reproduced in Obsidian. |
| List callouts built in, beta.32: List Callouts, Improved (danyim, 1.11.0, after mgmeyers' List Callouts; GPL-3.0-or-later, used under GPLv3 section 13 in this AGPL-3.0 plugin) ported: the editor extension (bands, markers, tag callouts anywhere on an item's first line, icons for tags), the reading-view post-processor and the three commands (next, previous, remove list callout). Its callouts are a highlight and a comment of each Zotero colour (Settings → List Callouts): syntax `#hl/<colour>` / `#cm/<colour>` (the colour names of "Annotation tags in source notes"), icon `lucide-file-input` / `lucide-square-dashed`, colour the annotation's own, but yellow a grey and gray a darker grey; each editable (icon from Obsidian's icon set), on by default, with the original's "icon instead of the bullet" and "colour nested items". They run alongside the List Callouts Improved plugin (beta.33; in beta.32 they paused while it was enabled, so they never drew for anyone who had it): a syntax set up in both is drawn twice, which is left to the user | `ui/editor/list-callouts/` (`extension.ts`, `post-processor.ts`, `tags.ts`, `commands.ts` ported; `model.ts`, `index.ts` new), `utils/evo-list-callouts.ts`, `settings/sections/list-callouts-section.ts`, `evoListCallouts` in `settings/types.ts`, `settings/evo-upgrade.ts`; `.zotflow-lc-*` in `styles.css`; tests `evo-list-callouts.test.ts` | Requested ("port it into our plugin permanently … on by default"). Class names `zotflow-lc-`; the original's icon grid (fuse.js and an alias table) is a searchable list here. |
| Annotations as list callouts, beta.32: in source notes a highlight starts with its colour's highlight syntax (instead of `#hl/<colour>`) and its comment's first line with the comment syntax; an empty syntax writes nothing. Highlights and comments dragged from the strip, the library's cards and the annotation browser into a note start with the same syntax; dropped inside a list item (a task too) they go where they were dropped, the others as items below it; anywhere else each becomes a list item of its own line. Beta.33: the per-colour text before and after a drop (Settings → Source Notes, "Highlights/Comments dropped into a note, by colour") is gone and cleared from `data.json` (`settings/evo-upgrade.ts`); in beta.32 it was still put in front of the syntax | `annotationItem()` / `commentLines()` in `utils/evo-source-note.ts`; `composeDrop()` / `handleReaderDrop()` in `ui/editor/evo-drop.ts`, `asListItems()` in `utils/evo-list-callouts.ts`; tests `evo-source-note.test.ts`, `evo-drop.test.ts`, `library-template.test.ts` | Requested. Source notes take the comment syntax when they are next updated. |
| Library cards as the strip, beta.32: an annotation card in the item pane and the annotation browser has one bar along what was marked and its comment, the comment in a rounded grey bubble after it (was: a second bar beside the comment) | `AnnotationCard` in `ui/evo-library/parts.tsx`; `.zotflow-evo-card-*` in `styles.css` | Reported ("still the old design of the double strip"). |
| Collection guide, beta.32/33: a subdued line with round ends runs under an open collection's arrow along its sub-collections. With "Indent sub-collections" off (the flat list the request showed; beta.33) each row inside an open collection draws its piece in the arrow's column; a sub-collection with an arrow of its own breaks the line, and so does a change of parent, so each collection's own sub-collections are one line. With indenting on (beta.32), one line per open collection along its indented group | `flatGuideMarks()` in `utils/evo-library-model.ts`; `.zotflow-evo-coll-group`, `.has-flat-guide` in `CollectionPane.tsx` and `styles.css`; tests `evo-library-model.test.ts` | Requested ("for sub collections mark a subdued rounded line"); beta.32 drew it only with indenting on, which the request's screenshot had off. |
| Zotero notes, beta.34: a note selected in the library shows in the item pane, and opens in a tab of its own (double-click, "Open in a tab" in its menu or the pane's button, a child note's chip under its item). Both: a small header (the note's collections, or the item it belongs to, and the date it was added, each a link back into the library), then the note as markdown in Obsidian's live-preview editor, its first line shown as the title with a thin line under it. Edits go through the edit queue into the note (marked for upload, so they sync as an edit in Zotero would); a sync, a source note's region or the other view of the same note updates the text unless something was typed meanwhile, and leaves the cursor and the user's own spelling alone (`noteState`). The tab has its own icon (a file with a "z"). Upstream's note editor view (the same embedded editor, without header or title line) is rebuilt on these parts; its `.zotflow-note-preview-*` styles are gone | `ui/note-editor/` (`ZoteroNote.tsx`, `zotero-note-editor.ts`, `note-title-extension.ts`, `view.tsx` replacing `view.ts`); `extensions` option in `ui/editor/markdown-editor.ts`; `noteState()` in `worker/services/item-note.ts`; `dateAdded` / `parent` / `notes` in `itemDetails()` of `worker/services/evo-library.ts`; `ItemDetails.tsx`, `actions.ts`, `menus.ts`, `ZOTERO_NOTE_ICON` in `ui/icons.ts` and `main.ts`; `.zotflow-note-*` in `styles.css`; tests `item-note.test.ts`, `evo-library.test.ts`, `note-title-extension.test.ts` | Requested ("full support for zotero notes"). Zotero's own note editor is ProseMirror and cannot run inside Obsidian's editor, so nothing of it is ported; the title rule (first line) is Zotero's. |
| Markdown Zotero has no HTML for is carried as syntax, beta.34: a code fence's info string (` ```js title=x `), frontmatter at the top of a note opened as a Zotero note, and task statuses other than `[ ]` / `[x]` (`[>]`, `[-]`, …) go into the note as their markdown text and come back as the same syntax. Before, the info string past the language and the frontmatter were lost, and custom statuses became plain checkboxes | `fenceFor()` / `carryFence()` / `readCarriedFence()` in `worker/convert/features/code-block.ts`; `worker/convert/features/frontmatter.ts` (new); `STATUS_PREFIX_RE` in `features/task-list.ts`; `frontmatter` option in `md-to-html.ts` / `html-to-md.ts`; tests `convert-carriers.test.ts`, `obsidian-syntax.test.ts` | Requested ("any markdown unsupported by zotero still gets synced just as syntax"). In Zotero a carried fence shows as a code block holding its own fence lines. |
| List callout bands, beta.35: in live preview a bullet item's band starts where a task item's does (measured from the start of the list marker, not the bullet dot's box, which sat about 9 px further in), and the band's top and bottom padding default to 4 px (Style Settings "Callout Padding: Top/Bottom"; were 0) | `alignCalloutBackgrounds()` in `ui/editor/list-callouts/extension.ts`; `--zotflow-lc-bg-top` / `--zotflow-lc-bg-bottom` in `styles.css` | Requested, from a screenshot. Reading mode unchanged. A value set in Style Settings stays. |
| Folder paths per device, beta.36: Zotero's storage folder, Zotero's data folder, the base folder of linked files and each group's shared folder are kept for this vault on this device (Obsidian's local storage), not in data.json, which syncs between computers with different paths (a Mac's `/Users/…` on Windows). The first time a device loads, the paths data.json holds are taken over where they exist on that device, and data.json keeps them empty from then on. An empty storage folder now means `<data folder or ~/Zotero>/storage` for the reader as well (before, only "Show file" used that; the reader asked for the setting), and `~` in a path is the home folder | `utils/device-paths.ts` (new); `loadSettings()` / `saveSettings()` in `main.ts`; `storageDir()` in `worker/services/attachment.ts`; `joinPath()` in `bridge/parent-host.ts`; descriptions in `source-notes-section.ts`, `evo-section.ts`, `evo-shared-folders.ts`; tests `device-paths.test.ts`, `attachment.test.ts` | Requested ("fix point 1": paths synced in data.json break other computers). |
| Reading-mode callout padding, beta.36: list callout bands in reading view default to 4 px top and bottom, as in live preview (Style Settings "Callout Padding: Top/Bottom (reading mode)") | `--zotflow-lc-bg-top-reading` / `--zotflow-lc-bg-bottom-reading` in `styles.css` | Requested ("the same new paddings should apply to reading mode"). |
| Zotero images, beta.36: image attachments show as images in the library (their own icon in the attachment column, "Image" in the item pane). A standalone image shows in the item pane, fitted and centred, with its size in pixels; a double-click there, on its row, on a child image's chip, or "open" on an item whose best file is an image opens it in an image tab. The tab fits the image (a click shows it at its own size and back) and has round arrows at the sides, only where there is a previous or next image, and ← / → do the same: it steps through the images of the list it was opened from, in that list's current order (standalone images, and the images attached to its items, by title). Dragging an image into a note embeds it from Zotero, `![title](zotero://select/library/items/KEY)` (groups: `…/groups/<id>/items/KEY`), not as a vault file: ZotFlow shows it in reading view and live preview from wherever the file is on this device (Zotero's storage folder, the cache, else downloaded), so the note is the same on every computer; without ZotFlow it is a link that selects the item in Zotero | `ui/evo-image/` (new: `view.tsx`, `open-image.ts`, `ImagePreview.tsx`, `image-source.ts`, `use-image-url.ts`, `list-order.ts`, `zotero-image-links.ts`); `"image"` in `attachmentKind()` / `bestKind()` of `utils/evo-library-model.ts`; `imageSequence()` in `worker/services/evo-library.ts`; `fileBlob()` in `worker/services/attachment.ts`; `openItem()` in `ui/evo-library/actions.ts`, `openItemPrimaryAttachment()` in `ui/tree-view/evo-browser.ts`; list order in `useSelection()` (`ui/evo-library/useItems.ts`); `ItemDetails.tsx`, `ItemTable.tsx`, `main.ts`; `.zotflow-image-*` in `styles.css`; tests `evo-zotero-links.test.ts`, `evo-library.test.ts`, `evo-library-model.test.ts` | Requested. Obsidian's own image view opens vault files only, so the tab is ZotFlow's. |
| Standalone files dropped into a note, beta.36: a PDF, EPUB or web snapshot without a parent item (no source note), dragged from the library into a note, drops as a link through the plugin's URI that opens it, `[title](obsidian://zotflow?type=open-attachment&libraryID=…&key=…)`; an image as its embed (above). Before, it dropped its title as plain text. From the sidebar tree the same holds for PDFs, EPUBs and images (the tree cannot tell a snapshot from a link to a web page). With Shift or Alt, the footnote or bibliography cites the items that have a source note; a drop of files alone inserts their links | `utils/evo-zotero-links.ts` (new); `setItemsDrag()` in `ui/evo-library/actions.ts`; `draggedItems()` in `ui/tree-view/evo-browser.ts`; `link` in `SourceLinksPayload` and `handleSourceLinkDrop()` of `ui/editor/evo-link-drop.ts`; tests `evo-zotero-links.test.ts`, `evo-link-drop.test.ts`, `evo-browser.test.ts` | Requested. It opens the file, not an annotation. |
| Reader touches, beta.37: in the note strip a selected entry's frame is 2px with square corners and ends 6px under its last line or comment bubble (taken from the gap below, so nothing moves); the comment bubble keeps 10px from the strip's right edge (was 4px; 14px are left of it, with the colour bar); the strip head's title is at normal weight. A popup's pointer (the colour picker's, a comment's) is part of its box: one outline and shadow round both, drawn from their shape (`drop-shadow`), where a second outline-coloured triangle and the box's own shadow left a seam at the pointer's base. The search bar is in Obsidian's interface font and sits below the page number, not over it | `_evo.scss` in the reader fork (`.zf-evo-card.is-active`, `--zf-evo-bubble-end`, `--zf-evo-active-pad`, `.zf-evo-head-title`, `.view-popup`, `.find-popup`) | Requested, from screenshots. |
| Strip comment editor, beta.38: writing a comment in the note strip keeps Obsidian's live-preview layout of lists (numbered, bulleted, tasks, nested: their hanging indent) — the strip had zeroed the padding of every editor line, which removed the inline indent Obsidian gives list lines; only the first and last line lose their outer padding now. A comment bubble's text runs to 4px from the bubble's right edge (was 8px) | `_evo.scss` in the reader fork (`.zf-evo-card .cm-content > .cm-line`, `--zf-evo-bubble-text-end`) | Requested, from a screenshot. |
| Edit annotation text in the strip, beta.38: "Edit annotation text" in a highlight's right-click menu, while the note strip shows, edits the quote in place in the strip (not the sidebar): Ctrl/Cmd+Enter or a click elsewhere keeps it, Escape drops it; Backspace and Delete there edit the text, not the annotation | `editText()` in `src/evo/strip-host.js`, `TextEditor` in `src/evo/note-strip.js`, `_sidebarEditAnnotationText()` in `src/common/reader.js` (reader fork); `.zf-evo-text-editor` | Requested. |
| Back and Forward, beta.38: Obsidian's Back / Forward (the command, the header arrows, a mouse's side buttons, a swipe) step through the reader's own history first — a jump from the strip, an annotation, a link, the outline — and leave the tab only when the reader has nothing further that way; the header arrows are enabled while the reader can go back or forward. Obsidian's hotkeys (Ctrl/Cmd+… combinations) work while typing a comment in the strip, and Alt+←/→ (Windows, Linux) there go back and forward in the reader | `ui/reader/reader-history.ts` (new: `readerStepsFirst()`, `readerNavButtons()`); `ui/reader/chrome.ts`, `evoNavigateStep()` in `ui/reader/bridge.ts`; `forwardHotkey()`, `historyKey()` in `src/evo/strip-host.js`, `evoNavigateForward()` in the reader fork; test `evo-reader-history.test.ts` | Requested ("clicking on annots to jump somewhere is not … integrated in the go back command"). |
| Reader menus in the interface font, beta.38: the reader's right-click menus use Obsidian's interface font | `.context-menu` in `_evo.scss` (reader fork) | Requested. |
| Library filter, beta.38: the filter fields of the library browser, collection tabs, library tables in notes and the full-text search have Obsidian's clear button (×) while they hold text; it empties the field and keeps the focus there. The trash's name starts 4px after its icon (was 8px) | `FilterInput` in `ui/evo-library/parts.tsx`; `.zotflow-evo-filter-box`, `.zotflow-evo-coll-icon` in `styles.css` | Requested. |
| Open in the default app, beta.38: "Open in default app" in the menu of an attachment (item pane) and of an item (table) opens the file in the system's app for it (a PDF viewer). A file in Zotero's storage folder or a linked file opens where it is; one ZotFlow only has in its cache (or downloads) is copied to the system's temp folder first (`zotflow-evo/<library>-<key>/<name>`), with a notice saying so. Desktop only | `openItemFileExternally()`, `externalCopyPath()`, `locateItemFile()` in `ui/evo-library/reveal-file.ts`; `ItemDetails.tsx`, `menus.ts`; test `evo-open-externally.test.ts` | Requested ("open it in the system default pdf app"). |
| Recently Read, beta.38 (both off by default, General settings): Zotero's Recently Read first under each library, and one list of every library's at the end of the pinned collections, each with a clock icon. Zotero's rule (`Zotero.Items.getLastRead`, ported): the items with an attachment read within two weeks of the latest read (of the library; for the global list, of all libraries), listed under their parent (a standalone attachment as itself), neither in the trash; the window is kept for the session, so what was read early in it stays while newer reads come in. Read means opened here (`lastAccessedAt`, this device only) or, in My Library, Zotero's synced `lastRead`. The list is sorted by last read, newest first, fixed as in Zotero, with a "Last read" column after the title, and for the global list a "Library" column naming each item's library. Both columns can also be added to any other list | `utils/evo-recently-read.ts` (new); `recent` in `EvoScope`, `recentlyRead()`, `lastRead` / `libraryName` in `rowsOf()` of `worker/services/evo-library.ts`; `lastRead`, `library`, `viewColumns()`, `RECENT_SORT` in `utils/evo-library-model.ts`; `renderRecent()` in `CollectionPane.tsx`; `LibraryBrowser.tsx`, `views.tsx`; `itemRead`, `settingsSaved` in `services/event-hub.ts`; `evoRecentlyRead`, `evoRecentlyReadAll` in `settings/types.ts`, `evo-section.ts`; test `evo-recently-read.test.ts` | Requested ("implement the standard recently read from zotero … also … a global recently read … at the bottom of the pinned section"). The global list is ZotFlow's own; Zotero has none. |
| Group authors in the note strip, beta.39: in a group library the strip shows who made an annotation — the Zotero user the library records as its creator (`createdByUser`; the reader's own name for a new one) — small and faint (the page number's size and colour) after the last line of its comment or note, always; after the text of a highlight without a comment only with "Authors after highlights" (Note strip appearance), so an annotation's name appears once. The name is pseudo-content (`::after`, `content: var(--zf-evo-author)`): selecting, copying or dragging the comment leaves it out. A comment ending in a code block, table or quote has the name on a line of its own at its end. A name a PDF brought with it (imported annotations; not authoritative) is not shown; in My Library nothing changes. The setting is kept for this vault on this device (Obsidian's local storage), not in data.json | `annotationAuthor()`, `cssString()` in `src/evo/strip-author.mjs` (new; test `test/evo/strip-author.test.mjs`), `Card` / `StripPreview` in `src/evo/note-strip.js`, `.zf-evo-author`, `.zf-evo-preview.has-author`, `.zf-evo-quote-text` in `_evo.scss` (reader fork; the quotation marks and the highlight opacity moved to `.zf-evo-quote-text`); `utils/evo-local-prefs.ts` (new), `authorsOnHighlights` in `noteStripSettings()` (`ui/reader/chrome.ts`) and `ReaderNoteStrip`, `evo-section.ts`; test `evo-local-prefs.test.ts` | Requested ("in group libraries always show authors on comments and give a setting to also show them on highlights (not synced setting just per vault)"). One name per annotation (not on both its highlight and its comment) is a choice made here. |
| Strip tab and ribbon, beta.39: the annotation strip tab (both kinds) has no Obsidian view header on the desktop (it has its own head; on a phone the header stays, as in the library). The ribbon has one ZotFlow button, "Open Zotero library" (the library in a tab); the Activity Center and the search buttons are gone from it (their commands stay) | `onOpen()` in `ui/evo-strip/strip-view.ts`, `pane-view.tsx` (`zotflow-evo-headerless`); `addRibbonIcon` in `main.ts` | Requested. |
| Solid strip background, beta.39: the note strip's frames (the head and the strip beside a PDF; the strip column beside a snapshot or EPUB) are painted with the strip's background instead of being transparent, so the browser can use subpixel (LCD) text smoothing in them on Windows and Linux. The strip anchored beside the pages moves with a transform and an animation, which may keep its text grayscale-smoothed; macOS has no subpixel smoothing at all | `HOST_CSS` in `src/evo/strip-host-pdf.js`, `#zf-evo-strip-column iframe` in `_evo.scss` (reader fork) | Requested ("make the reading side strip a solid background, to try to access the better font rendering"); an attempt, not checked on a screen. |
| Zotero's storage folder on by default, beta.39: "Use Zotero Storage Directory" is on for new installs (an existing data.json keeps its own value). A stored file that is not in the folder (Zotero has not downloaded it, no Zotero on this computer, a wrong path, no file name) is taken from the cache or downloaded, with a line in the log, where before it was an error; such a file is on its library revision for reader sharing. A file name that would leave the item's folder is still refused | `useZoteroStorage` in `settings/types.ts`; `getFileBlob()`, `readFromLocalStorage()`, `getReaderDocumentRevision()` in `worker/services/attachment.ts`; description in `source-notes-section.ts`; tests in `attachment.test.ts` | Requested ("make use zotero storage folder default for all future installation"). The fallback is needed for that default: without it a new user without Zotero desktop could not open a file. |
| Chicago styles bundled, beta.17: Chicago author-date and Chicago notes and bibliography (CSL styles repository, CC BY-SA 3.0) come with the plugin and are put in the style cache when the worker starts if missing (`seedStyle()`); Chicago author-date is the default style (an existing setting of `apa`, upstream's default, is changed once) | `worker/csl/assets/bundled-styles.ts`, `seedBundledStyles()` in `worker/services/csl-render.ts`, `seedStyle()` in `worker/csl/api.ts`; `cslDefaultStyleId`, `evoChicagoDefault` in `settings/types.ts`, `settings/evo-upgrade.ts`; tests `evo-footnote-notes.test.ts`, `evo-upgrade.test.ts` | Requested ("chicago author date is standard for me … pre-downloaded"). |

Known limits and open checks of these (as of 1.7.1-beta.39):

- beta.39, checked outside Obsidian (unit and integration tests with
  mutation checks; the strip with authors after comments, lists and
  highlights, with and without quotation marks, in the reader built and
  run in Chromium, with a stand-in for Obsidian's markdown renderer).
  Not checked in Obsidian: the names after comments as Obsidian renders
  them (the rule expects its blocks directly in the container, as the
  strip's other rules do), the strip tab without its header, the ribbon
  button, and whether text in the strip looks sharper with the solid
  background (it cannot be seen headless).

- beta.38, checked outside Obsidian (unit and integration tests with
  mutation checks; the strip editor, the text editing, the history keys
  and the hotkey hand-over in the reader built and run in Chromium with
  Obsidian's stylesheet; the library's left pane and the Recently Read
  table rendered from the real components). Not checked in Obsidian:
  that Obsidian's keymap acts on a hotkey handed over from the strip,
  Back and Forward through the reader's history and the header arrows'
  state, "Open in default app" on a real system. A mouse's side buttons
  inside the reader's pages go to the reader itself, not to Obsidian.
  Recently Read does not know what was read in Zotero in a group
  library (Zotero keeps that in a synced setting ZotFlow does not read)
  and does not write a read here back to Zotero; a reader tab restored
  when Obsidian starts is not counted as a read.

- beta.37, checked in the reader built and run in Chromium (no Obsidian
  theme: the search bar's font there is the fallback, not Inter). Not
  checked in Obsidian: the pointer with a theme's colours, the frame in
  the strip anchored beside the pages (rendered: the list).

- beta.36, checked outside Obsidian only (unit and integration tests with
  mutation checks; the item pane's image and the image tab rendered in
  Chromium with Obsidian's stylesheet). Not checked in Obsidian: a
  `zotero://` image shown in live preview and reading view (Obsidian's
  source was read: both make an `<img>` of any address, and its sanitizer
  keeps unknown schemes), the arrow keys in the tab, a drop into a note,
  the move of the paths out of data.json on a real second computer.
  Images in notes stay loaded until Obsidian closes or the plugin
  reloads. On a phone or tablet an image needs ZotFlow's cache or a
  download (there is no storage folder to read).

- beta.35, not checked in Obsidian: where the bullet band now starts
  (no test measures Obsidian's list layout; the change follows the
  screenshot's measurements).

- beta.34, checked outside Obsidian only (unit and integration tests with
  mutation checks; the note pane and tab rendered in Chromium with
  Obsidian's stylesheet, a plain CodeMirror standing in for Obsidian's
  live preview). Not checked in Obsidian: the live preview inside the pane
  and the tab, the tab icon, typing while a sync arrives, an edit reaching
  Zotero. Unreferenced link definitions are still dropped, `[[x*y*z]]`
  and `$a|b$` in a table cell still change, and a Zotero code block
  written exactly like a carried fence is read as that fence.

- beta.33, checked outside Obsidian only (unit tests with mutation
  checks; the flat collection list rendered in Chromium with Obsidian's
  stylesheet). Not checked in Obsidian: the callouts drawn while List
  Callouts Improved is enabled too.

- beta.32, checked outside Obsidian only (unit tests with mutation
  checks; the reading-view post-processor, the settings page, the library
  cards and the collection guide rendered in Chromium with Obsidian's
  stylesheet; the strip in Chromium with a stand-in for the plugin). Not
  checked in Obsidian: the editor's callouts (live preview), the callout
  commands, an actual drop into a note, the key recovery at startup.
  Underline, note, image and ink annotations keep their `#ul/…` tags and
  are not callouts.

- beta.31, checked outside Obsidian only (unit tests; the reader in
  Chromium with a stand-in for the plugin): the colour keys, the page
  field, the strip's text size, the search button, the centring, the
  snapshot scrollbar, the hidden-tab guard. Not checked in Obsidian: the
  status bar sign and the library's dot, Ctrl/Alt drops into a note (and
  which keys an OS keeps for itself while dragging: Alt-drag on some
  Linux desktops moves the window), the header's page field, the
  bibliography text with styles other than Chicago author-date, and the
  `[[` suggestions and hover previews in the strip (the cause was found in
  Obsidian 1.15.1's code and the frame walk it does was run in Chromium;
  the popups themselves were not seen). The freeze reported with beta.30
  was not reproduced; the hidden-tab guard and the refresh guard after a
  failed sync are the two plausible causes that were removed.

- beta.30, metadata for a dropped PDF: the ports pass the translators'
  own test cases (Crossref Unixref 15, DataCite 15, CSL JSON 1, arXiv's
  search case), with fields Zotero's schema has added since those cases
  were recorded (a DOI on every type, a publisher on articles) allowed.
  The whole chain ran once on two public PDFs (an arXiv paper, a PLOS ONE
  article) outside Obsidian: the Document Worker in Chromium, Zotero's
  live recognizer, doi.org and the arXiv API, both recognized correctly.
  Not checked: a drop in Obsidian itself (from the system and from the
  file explorer, Shift on each platform), the writes to Zotero's servers
  (the same writer as the browser connector's), EPUBs (Zotero recognizes
  them, this does not). Differs from Zotero: the ISBN step uses ZotFlow's
  lookup (Open Library, then Google Books) instead of Zotero's MARC
  catalog translators; ISBNs are not hyphenated; no "Undo Retrieve
  Metadata", no report to Zotero, no setting to turn it off (Shift skips
  it per drop); groups with a shared folder refuse dropped files.

- beta.26: "at once" is after Zotero's answer to the write (one round
  trip), not before it; a file shows when its upload is done. Storing a
  save early was checked with the real SyncService against the fake
  server (a sync after it finds nothing new, no conflict, a removal
  agrees), not against Zotero's servers. The open-access search differs
  from Zotero where Obsidian is not a browser: a landing page is searched
  for its `citation_pdf_url` instead of being run through the
  translators, redirects are followed by Obsidian's request, no custom
  resolvers (Zotero's hidden `findPDFs.resolvers`), no captcha window,
  English titles.

- beta.25, browser connector: checked with unit tests, over real HTTP,
  and end to end with the built extension in Chromium (its MV3 build has
  the same code that was changed) against ZotFlow's server with Zotero's
  web API faked; not in Firefox itself (its PDF viewer and MV2 background
  page), not in Obsidian, and not against Zotero's servers (that the API
  takes keys made by the client, and the version handling of PATCH and
  DELETE, are from its documentation and what the Connector itself does
  when it saves to zotero.org). Not saved yet (beta.25; snapshots and
  open-access PDFs came in beta.26): recognizing a standalone PDF's
  metadata, tag autocompletion, imports (RIS, BibTeX files), Google Docs.
  The extension is unsigned (a temporary add-on until Mozilla signs it),
  and its strings other than its name still say Zotero.

- beta.17/18: numbered footnotes were checked in unit tests (with a random
  search over 2000 notes), CodeMirror state tests, and a browser rig (a
  CodeMirror editor with the extension, citeproc with the bundled style,
  since beta.18 a stand-in for Obsidian's footnote classes and a theme's
  line padding; since beta.20 Obsidian 1.15's own footnote CSS from its
  app.css and a stand-in for its hover), not in Obsidian itself: how its own Live Preview footnote styling and its
  `editor.transaction` (assumed one dispatch, so one undo step) combine
  with this, and the reading view's footnote markup (the post-processor
  looks for `section.footnotes li`, `li.footnote-item`,
  `li[data-footnote-id]`) are unverified. A rendered note is not updated
  when the item changes in Zotero until the note's footnotes change.
  Notes with named footnotes (`[^smith]`) are renumbered on their first
  footnote edit. A second definition of a number stays as a note without
  a reference. Export (Pandoc or other) is not done.

- beta.16: book sections were checked against stand-ins for Zotero's API
  (the item, the PDF, the annotations) and the panel in the browser rig,
  not against Zotero's servers or in Obsidian; that Zotero takes image
  and ink annotations made through the API (it renders an image
  annotation's picture itself) is from its data model. The table's
  right-click relies on Obsidian's note menu listening on an element
  around the block (bubbling), not before it. The header's back arrow is
  placed by measuring the header's page number; not looked at in
  Obsidian or Minimal's focus mode. The full-text fixes were checked with
  real WAL files and FTS5 indexes made by SQLite, not with a running
  Zotero.

- The list-format note, the shared folders and the code block were
  checked in unit and integration tests and the browser rigs, not in
  Obsidian: Obsidian's own YAML writer, a real HU-Box WebDAV server, Live
  Preview's handling of keys and clicks inside the table block, and
  Templater's `create_new_note_from_template` with a text template (its
  API as of Templater 2.x) are untested. Removed annotations are known by
  the note's data block: a note rendered by an older template has none,
  so what was removed before the switch is not there to keep.

- beta.14: the Anna's key is kept in SecretStorage as `evo-annas-key`
  (`utils/credentials.ts`). Obsidian takes only lowercase letters, digits
  and dashes as a secret ID and throws on others; "evoAnnasKey" (since
  beta.9) made every settings save throw before data.json was written
  ("secret ID is invalid", e.g. on "Refresh Libraries"). A refused secret
  no longer stops the save; a key under the old ID is moved. Test
  `evo-credentials.test.ts`.

- Showing a file uses Electron's `shell` from Obsidian's window; checked
  in unit tests (the paths) only, not in Obsidian. Minimal's focus-mode
  rule follows Minimal's own selectors (focus-mode.scss) as of October
  2026; a later Minimal may need it changed.
- Linked files: the fork blocked them from beta.7 to beta.14 though
  upstream reads them on desktop since the beta.9 merge; open since
  beta.15 (asked).

- Revert and the item type change were checked against stand-ins for
  Zotero's API, not its servers. That the API takes `deleted` when an
  item is created (the copy goes straight to the trash) is from Zotero's
  data model, not a run against it. The item editor was checked in the
  browser rig with stand-ins; Obsidian's own selects and inputs may look
  a little different there.

- PDF editing was checked on generated PDFs (rewrites read back with
  pdf.js and pdf-lib, a straightened page measured level again) and its
  upload against a stand-in for Zotero's API. Not run against Zotero's
  servers: replacing a file, the annotation update reaching Zotero and a
  second client, and the extracted PDF being opened after its sync.
  Annotations whose rects span the cut are put on the half their middle is
  in. Ink is moved, not cut.
- OCR (beta.11) was checked in Chromium with the plugin's own code and
  embedded files on generated scans (a plain one, one with an old OCR
  layer, a tilted one straightened in the same run, one shown with
  /Rotate 90): the text read back with pdf.js is right, umlauts included,
  and sits where the image shows it. Not checked inside Obsidian (its
  pdf.js and worker policy), on a phone, or on real scans of old print.
  Pages upside down or sideways in the scan itself are not turned first
  (that needs Tesseract's legacy orientation model). A page with fewer
  than 40 drawn characters (a stamp, a header) counts as a scan.

- Automatic sync was written against Zotero's own streaming client and is
  covered by unit tests with a fake stream; it had not yet been run against
  `stream.zotero.org` when it was released for testing.
- Every completed sync, automatic ones included, makes upstream refresh
  open readers and (with "auto update source notes" on) rewrite the source
  notes of changed items.
- The pane rule for new reader tabs activates a tab in the target pane
  before asking Obsidian for a new tab; it relies on Obsidian adding the
  new tab to the active pane.
- Two library trees at once (sidebar and tab) are two independent copies
  of upstream's tree view.
- Wrapping `workspace.openLinkText` changes what a click on a source note
  link does everywhere in Obsidian, including in notes that other plugins
  render. It can be switched off in the settings.
- `readerCommentPopupSuppressed`, `readerNoteStripCollapsed` and
  `evoHighlightDropTemplate` may still sit in a `data.json` written by
  beta.2 or beta.3, and `readerNoteStripBanner` stays in it. Nothing reads
  them.
- The library browser, the collection tabs and the annotation browser were
  checked in a browser rig with stand-ins for Obsidian (icons, menus,
  markdown) and the worker; Obsidian's real icons, menus, styles and web
  viewer have to be looked at in Obsidian. The web viewer is opened with
  view type `webviewer` and state `{ url, navigate }`, which is not in the
  public API.
- Saving a file to an item (beta.7) was checked against stand-ins for
  Zotero's and Anna's servers (`tests/unit/evo-attach-file.test.ts`); it
  has not run against them. Whether the web viewer fires Obsidian's link
  menu (`url-menu`) for links inside the page, whether a fast download link
  needs the page's login, and what address Anna's viewer has are not known
  here; the route that worked is named in the notice.
- Ctrl/Cmd+Alt+F on macOS is also Obsidian's "search and replace" in an
  editor; which of the two runs there is up to Obsidian.
- Full-text search was checked against copies of a real `fulltext.sqlite`
  and `zotero.sqlite` (Zotero 7.1/8) in Chromium, the view in the browser
  rig. Not checked here: the form of `.zotero-ft-cache` (whether pages are
  separated by form feeds, which gives the snippets their page), and the
  worker inside Obsidian. Without whole words a query also finds words
  that start with it, not words that contain it elsewhere (the index knows
  word starts only). (Until beta.15 whatever Zotero still kept in the
  `-wal` files was not in the copies; since beta.16 they are read too.)
- Renaming and moving collections, and the new item from an ISBN, were
  checked against stand-ins for Zotero's API, Open Library and Google
  Books.
- Creating, trashing and restoring collections (beta.9) were checked
  against a stand-in for Zotero's API; that the API takes `deleted: false`
  for a collection to restore it is from Zotero's data model, not from a
  run against it. Renaming a file sends only the new `filename` with the
  next sync; not checked against Zotero's servers or a second client.
- The annotation strip tab follows editors whose update listener Obsidian
  runs. Whether Kanban's card editors are among them is not known; if not,
  kanban-evo has to say which card is being edited. Reading view has no
  cursor: there only the note itself (a source note) is followed. The
  strip tab loads the whole document for each item it shows (hidden); a
  move to another item opens it anew. An EPUB has no strip. (The item
  pane kind of strip tab, beta.10, loads only the item.)

### Reader (`pad-mac/obsidian-zotero-reader-evo`)

All fork logic is in `src/obsidian-evo.js`, `src/evo/` and
`src/common/stylesheets/components/_evo.scss` (all new). Upstream files
only call into them; every such line is marked `ZotFlow Evo`.

| Change | Where | Why |
| --- | --- | --- |
| Obsidian's variables are read from the computed style of the element hosting the reader and written into the reader document and each view iframe | `refreshResolvedObsidianVariables()` / `applyResolvedObsidianVariables()` in `obsidian-evo.js`. Hooks in `src/index.obsidian.reader.js`: start of `createReader()`, start of `applyColorSchemeForAll()`, first line of `adoptObsidianStyles()` | Upstream only copies variables from rules whose selector is exactly `body`, `:root`, `.theme-light` or `.theme-dark`; anything a theme, snippet or Style Settings sets elsewhere was missed and the reader showed the default palette. Variables a reader document declares itself are never overwritten, and `--page-border` is never copied (same as upstream's filter). |
| Toolbar and the area around the page use `--background-primary` | `_evo.scss` overrides `--color-toolbar`; `main.scss` imports `components/evo` last | Requested. Upstream maps `--color-toolbar` to `--file-header-background`. |
| Toolbar can be hidden | `applyToolbarHidden()` sets `body.zf-evo-toolbar-hidden`; layout in `_evo.scss`. Child API `setToolbarHidden` in `src/index.obsidian.js`, option `toolbarHidden` read in `createReader()` | Requested. |
| Note strip beside a PDF or a snapshot | `src/evo/note-strip.js` (React: the head and the entries), `src/evo/strip-host.js` (the strip's frames and what is the same everywhere), `src/evo/strip-host-pdf.js` (their place in the PDF view), `src/evo/strip-host-dom.js` (their place beside a snapshot), `src/evo/strip-layout.mjs` (what is listed, in what order, and where; tests in `test/evo/`, added to `npm test` in `package.json`), strip styles in `_evo.scss`. Hooks: import, `<EvoNoteStrip>` and one more popup condition (`hasNoteStrip()`) in `reader-ui.js`; option `noteStrip`, `setNoteStrip()` and `syncThemeFollowers()` in `src/index.obsidian.reader.js`; child API `setNoteStrip` in `src/index.obsidian.js`; reader state key `zfEvoStrip`; event `noteStripChanged` to the plugin (`reportNoteStrip()` in `obsidian-evo.js`) | Requested; see "How the note strip works" below. Which kinds of document have a strip is decided in one place, `hasNoteStrip()` in `obsidian-evo.js` (and its twin in the plugin's `chrome.ts`). |
| Icon of a note on the page's right edge is not drawn while the strip is open | `isNoteShownInStrip()` in `obsidian-evo.js`; three lines in `_pushNote()` of `src/pdf/page.js` | A note written in the strip is stored as a Zotero note annotation against the right-hand edge of its page; the strip shows it. With the strip closed the icon is drawn as usual. |
| A refresh of the annotations from the plugin leaves alone what was written in the reader a moment ago | `noteLocalAnnotationWrites()` / `annotationsNewerHere()` in `obsidian-evo.js`; hooks in `onSaveAnnotations`, `onDeleteAnnotations` and `refreshAnnotations()` of `src/index.obsidian.reader.js` | The plugin refreshes the reader from its database after every sync. With automatic sync that can land while a comment is being typed, and the database copy read a moment earlier would take back the last words (or bring back a deleted annotation, or drop a new one). Protected: annotations still waiting to be saved, and for 4 s after they were handed over. |
| A note made in a snapshot gets the sort index of its own paragraph | Six lines in `getAnnotationFromRange()` of `src/dom/snapshot/snapshot-view.ts` | Upstream counts a note's sort index to the start of the *parent* of the paragraph it stands on (the range it is given starts there), plus the paragraph's number among its siblings. In any list by sort index, the strip and Zotero's own sidebar alike, the note then stands at the top of its article instead of at its paragraph. Notes stored that way earlier are not rewritten; the strip orders them by their paragraph (`withPlaces()` in `strip-host-dom.js`). |
| Note strip, beta.8: the head's buttons fade (out 140 ms, in 90 ms); no + button; a page filter button (PDF) opens sliders under the buttons — white threshold, contrast, saturation — which close when the pointer leaves the strip; a right-click on the title asks the plugin for its menu, a click on an author's name for their note (`noteStripAction` ids `title-menu`, `person:<name>`) | `StripHead`, `FilterPanel`, `HeadBanner`/`Byline` (`authorList`) in `note-strip.js`; the `hover` event of `strip-host.js`; styles in `_evo.scss` | Requested. |
| Colour filter over PDF pages, KOReader-like: saturation (an `feColorMatrix`), then one tone curve (an `feComponentTransfer` table): a white point (`whiteThreshold`: everything that close to white becomes white) and a gamma (`contrast`: above 1 text darker, white and black stay). On each page's canvas only (text layer, annotations untouched), also with the strip hidden | `applyPdfFilterTo()`, `applyPdfFilter()`, `pdfToneTable()` in `obsidian-evo.js`; called from `applyNoteStrip()` and an effect in `EvoNoteStrip` (views drawn again) | Requested ("white threshold, contrast and saturation"). Brightness is left out: a white point lifts the light greys of a scan without moving black, which is what makes faint scans readable. |
| Opening at a search: `navigate()` of the reader's adapter takes `evoFind` and opens the find bar with it (`startFind()`), after going to the place given with it | `navigate()` in `src/index.obsidian.reader.js`; `startFind()` in `obsidian-evo.js` | For the plugin's full-text search. |
| Note strip, beta.7: the head's buttons and colour filters show only while the pointer is over the strip (head or comments; a short linger covers the crossing); hidden they keep their room. The Obsidian view's header buttons stand first in that row (`actions`), then highlights and +; the filters move to a second line when the strip is narrow. New highlights icon (Lucide's highlighter: struck through when off, inked and accented when on); + is Lucide's plus | `_trackHover()` and `toTopPoint()` in `strip-host.js`; `StripHead`, `ViewAction`, `IconHighlights` in `note-strip.js`; `reportNoteStripAction()` in `obsidian-evo.js` (event `noteStripAction` with the click's place in the reader's document); styles in `_evo.scss` | Requested. The hover class is on the body of both documents (the root's classes are the reader document's). |
| Note strip, beta.7: anchored, with no comment in view, a small arrow at the top and/or the bottom with the page of the nearest comment that way | `arrowTargets()` in `strip-layout.mjs` (tested); `setArrows()` and the arrows' styles in `strip-host-pdf.js`; an effect in `Strip` | Requested. The arrows are in the PDF view's document, over the strip, and take no clicks (that document is the PDF view's). |
| Note strip, beta.7: a list whose comments are all folded away no longer says "No comments yet"; the head's title draws `<i>` in italics | `any` of the model in `Strip`; `titleRuns()` in `strip-layout.mjs` | Fixes. |

| The strip alone (beta.9, the plugin's annotation strip tab): `stripOnly` in the strip settings puts `zf-evo-strip-only` on the reader's body, the PDF view's root and the strip's documents: no toolbar or sidebar, the pages (or the snapshot) hidden, the strip across the whole reader as a list, no resize handle, no page filter. The page number opens the place, as does Ctrl/Cmd+click on an entry (`noteStripOpen` to the plugin); headings too. A click under an entry still starts a note after it; a click with nothing above does nothing (the place being read is not in sight) | `applyNoteStrip()`, `reportNoteStripOpen()`, `STRIP_ONLY_CLASS` in `obsidian-evo.js`; `setStripOnly()` in `strip-host.js`, `_applyStripOnly()` in `strip-host-pdf.js`; `stripOnly` in `Strip`, `StripHead`, `Card` (`onOpen`), `EvoNoteStrip` in `note-strip.js`; `_evo.scss` | Requested. |

| pdf.js patches (beta.10): `pdfjs/patches/*.patch` are applied to the pdf.js submodule by `pdfjs/build` before it builds (skipped when already applied), so CI builds them too. `0001-zf-evo-page-filter.patch`: the theme's `Blender` filters a page's pixels and colours through `window.zfEvoPageFilter` before it maps them to the theme | `pdfjs/patches/`, `pdfjs/build` | The page filter has to act before the theme, or a whitened scan stays grey-white instead of taking the theme's background. |
| Page filter, beta.10 (replaces beta.7/8's SVG filter): KOReader's order and units — saturation, then contrast as a gamma (0.8–50, `v' = 255·(v/255)^g`), then every pixel at or above the white threshold (16–255, 255 off) becomes white, as k2pdfopt's `bmp_adjust_contrast` then `bmp_paint_white`. Logarithmic sliders; the panel stays open until closed (Reset, Close). With no theme an identity theme is set so the Blender runs. Kept per PDF by the plugin; one in the PDF's Info (`ZotFlowEvoPageFilter`) is used when the plugin has none | `src/evo/page-filter.mjs` (tests in `test/evo/page-filter.test.mjs`); `applyPdfFilter()`, `adoptPdfInfoFilter()` in `obsidian-evo.js`; `FilterPanel` in `note-strip.js` | Requested ("like KOReader, bigger ranges", "take the Obsidian theme background", "store it per PDF"). |
| Beta.10 reader details: the PDF's scrollbar shows only while the pointer is over it (fade in 90 ms, out 140 ms); the strip's own scrollbar is hidden; a page number (label, page / pages) at the strip's top left outside it, while the pointer is over the strip (with the strip hidden the plugin shows it in the tab bar, `pageInfo` event); a fold-all button for the outline headings in the strip (a different, two-chevron icon); the next-annotation arrows take clicks and sit 40 px from the strip's top and bottom | `src/evo/scrollbar-hover.js`; `setPageInfo()`, arrow styles in `strip-host-pdf.js`; `IconFoldAll`, `foldAll` in `note-strip.js`; `reportPageInfo()` in `obsidian-evo.js`; `_evo.scss` | Requested. |
| PDF editing menu (beta.10, Zotero PDFs only, not in the strip tab or for PDFs in the vault): option chips, then Cancel and Process. Split: a red line across the pages, dragged; Shift+drag moves one page's line alone (blue), Shift+double-click puts it back. Straighten: each page's tilt measured here (projection profiles as Leptonica's `pixFindSkew`: Otsu threshold, sweep ±5° in 0.25°, then 0.02°; guards: at least 1500 ink points, the best angle not at the edge of the sweep, best/worst score ≥ 4, under 0.1° left alone). Remove outline (beta.12: the outline editor's Clear). Extract: a page range (labels or page numbers), Shift+click for a range, Ctrl/Cmd+click to add or drop a page (green outline), a searchable collection list, "open the new PDF". The request goes to the plugin (`pdfEditRequest`), which rewrites and uploads | `src/evo/pdf-edit-panel.js`, `src/evo/pdf-edit-overlay.js`, `src/evo/page-range.mjs` (tests in `test/evo/`); the tilt measure moved to the plugin in beta.12; `IconPdfEdit` in `note-strip.js`; parent API `evoListCollections` | Requested. |
| OCR in the editing menu (beta.11): a "Recognize text" chip when the plugin offers OCR (`evoOcrLanguages`), with the languages installed as small chips (those chosen last on; at least one), "Install more…" (opens the plugin's settings, `evoOpenOcrSettings`) and a hint; the request carries `ocr: { languages }` | `useOcrLanguages`, the OCR block in `pdf-edit-panel.js`; `.zf-evo-chip.is-small`, `.zf-evo-edit-languages`, `.zf-evo-edit-link` in `_evo.scss` | Requested. |
| Reader, beta.12: the head's buttons and colour filters show only while the pointer is over the head (not the comments); the title 14px, weight 500; the page number beside the strip and the pages' scrollbar always visible while the strip is shown (on hover again when it is hidden); as a list, the strip scrolls until its last entry is at the top (room after it, measured as drawn), and an entry just made is scrolled to the top; the plugin's appearance settings (`appearance`: quotation marks, highlight opacity, spacing — also a gap between anchored entries, `layoutCards({ gap })`); a pencil button draws the plugin's item editor into the head | `HEAD_HOVER_CLASS` in `strip-host.js`; `strip-host-pdf.js`; `ListTail`, `knownIds`, `ItemEditorHost`, `IconPencil` in `note-strip.js`; `strip-layout.mjs`; `_evo.scss` | Requested. |
| PDF editing menu, beta.12: Shift+click ranges work (the range field echoed the picked pages back, which reset the range's start); "Page numbers" (ranges read from the PDF's labels; "+ Range from this page"; decimal or roman; first number) and "Outline" (the PDF's outline read with pdf.js; page typed as the PDF will show it; ‹ › and Tab/Shift+Tab for the level; ↗ goes to the page; Sort, Clear) — not together with a split; "Revert" (the copies, alone); straighten is now measured by the plugin; "Remove outline" is gone (the outline editor's Clear) | `setPicked()` in `pdf-edit-overlay.js`; `src/evo/pdf-structure-editors.js`; `pdf-edit-panel.js`; `deskew.mjs` removed (now the plugin's) | Requested. |
| Popups, beta.13: the comment bubble (annotation popup, with the strip hidden) takes the keyboard when it opens, the cursor at the end of the comment, as in Zotero; one popup per annotation (keyed), and the editor's changes go to the annotation shown (its `onChange` was the first render's, so a popup that moved on to another annotation wrote into the first; `popupAnnotation`, undefined, in its drag and colour handlers, is `annotation`). The bubble and the colour bubble on `--background-primary`, the comment bubble in `--font-interface`, 300 px wide; every view popup rounded 12 px; the bubble's page is its number alone, in tabular figures. The colour bubble's highlight / underline switch is hidden unless the plugin's setting brings it back (`html.zf-evo-tool-toggle`), and without it a colour always highlights (an underline mode chosen before would stay on, out of sight). Highlights are drawn with rounded corners: 2 pt in PDFs (at most a quarter of the line; the rects' `radius`), 3 px in snapshots and EPUBs (the path, drawn the same way round so overlapping lines still make one shape) | `obsidian-editor.js` (`autoFocus`, `focusAtEnd()`), `annotation-popup.js`, `preview.js`, `reader-ui.js`, `selection-popup.js`, `selectionToolToggleShown()` in `obsidian-evo.js`; `_pushHighlight()` in `src/pdf/page.js`; `annotation-overlay.tsx`; `_evo.scss` | Requested. |
| Reader, beta.15: the item editor in the strip's head as tall as its rows (it scrolls only when it would leave less than 120 px of the column; `--zf-evo-room`, measured on the column — the head's frame is as tall as its content, so `vh` measured itself); as a list, an annotation just made (here or in the pages, at most three at once, made in the last minute) is scrolled to the top of the strip, opened or not; the outline sidebar shows each entry's page (label, else number) subdued in tabular figures, titles at weight 500; no PDF editing menu where the plugin says why not (`evoPdfEditBlocked`: a linked file, a group's shared folder) | `strip-host.js` (`_roomObserver`), `note-strip.js`, `outline-view.js`, `reader-ui.js`, `_evo.scss` | Requested. |
| Reader, beta.16: the strip's outline headings show their page (label, else number) subdued in tabular figures, at weight 500, also beside the page; a right-click on one goes to the plugin with the outline (`evoHeadingMenu`: headings with level and page, the one clicked, page labels, page count, the point in the reader's document) for "Create book section…"; child calls `evoSectionContext` (outline, labels, pages, page read) and `evoNavigateBack`; a grey back arrow under the page number beside the strip while the reader can go back (its own `navigateBack()`), and `back` with the page sent to the plugin for its header; the outline editor's "+ Entry at this page" takes the text selected in the PDF as the title and its page | `Heading`, `handleHeadingMenu` in `note-strip.js`; `reportHeadingMenu()` in `obsidian-evo.js`; `src/evo/back-arrow.js`; `evoSectionContext()`/`evoNavigateBack()` in `index.obsidian.reader.js` and `index.obsidian.js`; `selectionInView()` in `pdf-structure-editors.js`, `pdf-edit-panel.js`; `_evo.scss` | Requested. |
| Reader, beta.27: a comment (or a note) stands on a light grey from edge to edge of the strip, theme-aware (the text colour at 6 %), 5 px above and below, its text in the gutter's line; no more colour bars for it (a highlight keeps its one bar); a note's page number on its first line; anchored entries at least 4 px apart, so comments one after another stay apart. As a list, an entry just made is no longer scrolled to the top: in the upper half it stays; lower down or out of view it is brought to the middle in a 260 ms ease-out scroll (stopped by the wheel, a touch or a key; a jump with reduced motion) | `halfwayScroll()`, `easeOut()` in `strip-layout.mjs` (tested); `revealNewEntry()`, `ANCHORED_MIN_GAP` and the `is-comment-first` card class in `note-strip.js`; `--zf-evo-comment-fill`, `--zf-evo-comment-pad` in `_evo.scss` | Requested. |
| Reader, beta.28: a comment has one bar in the annotation's colour again (beta.27 had none), inside its grey along its text; the bars have fully round ends | `note-strip.js`, `_evo.scss` | Requested. |
| Reader, beta.29: a highlight and its comment share one bar, from the first line of the one to the last of the other, over the comment's grey (`is-joined`); either alone keeps its own | `note-strip.js`, `_evo.scss` | Requested. |
| Reader, beta.31: a PDF view in a tab that is not shown (Obsidian hides it with `display: none`) no longer passes resizes on to pdf.js (the strip shown, hidden or resized, a window resize): pdf.js fitted the pages to a width of nothing (a negative zoom it never left, every page counted as in view). When the view has a size again the pages are fitted again and what is in sight drawn — also after Zotero's suspension ended while the tab was in the background (blank pages until a scroll) | `src/evo/hidden-view-guard.js` (wraps `eventBus.dispatch` for `resize`; a `ResizeObserver` on `#viewerContainer`); hook in `pdf-view.js`; test `test/evo/hidden-view-guard.test.mjs` | Reported ("pages are not showing until i scroll"); reproduced with the reader in Chromium, and fixed there. |
| Reader, beta.31: with text selected, keys 1–8 take the colour bubble's colour in its order (yellow, red, green, blue, purple, magenta, orange, gray), as a click on it | `pickSelectionColorByKey()` in `obsidian-evo.js`; hook in `common/keyboard-manager.js` | Requested. |
| Reader, beta.31: a snapshot's own scrollbar style (`scrollbar-color` / `scrollbar-width`, which in Chromium turn off `::-webkit-scrollbar` styling) gives way to Obsidian's scrollbar | `forceDocumentScrollbar()` in `obsidian-evo.js`; hook in `adoptObsidianStyles()` | Reported ("some html snapshot get a different thicker scrollbar"). |
| Reader, beta.31: the page number beside the strip is a button: a field for a page (see the plugin's "Go to page") | `src/evo/page-jump.js`, `PdfStripHost.editPage()` | Requested. |
| Reader, beta.31: a comment's grey is a rounded bubble that starts after its colour bar (as much room left of the text as right), not behind the bar from edge to edge | `.zf-evo-row.is-comment::before` in `_evo.scss` | Requested. |
| Reader, beta.31: `[[` link suggestions and a link's hover preview in the strip's comments. Obsidian places these popups by walking up the frames through `.win`, which its enhance.js defines in the windows that load it; the PDF view's frame between the reader and the strip did not, so the walk threw and nothing opened. That frame gets the two getters (`doc`, `win`) as enhance.js defines them | `lendFrameGetters()` in `src/evo/strip-host.js` | Requested ("internal links dont get the popup preview … the link suggestion does not come up"). |
| Reader, beta.31: an annotation clicked on the page brings its entry in the strip (as a list) to the middle in a short animated scroll, as a new one is; a click in the strip itself does not move it | `openedFromPage` in `note-strip.js` | Requested. |
| Reader, beta.31: a search button in the strip's head opens the reader's own search bar (also with the toolbar hidden), which then stands left of the strip instead of over its head; the strip's buttons when on are only a little stronger (no accent colour), no focus ring; its resize edge a neutral line | `note-strip.js` (`IconSearch`, `toggleFind`), `READER_ON_CLASS` in `strip-host-pdf.js`, `_evo.scss` | Requested. |
| Reader, beta.32: a comment's bubble starts a little further from its colour bar (gutter 22 px, was 18; 8 px inside, was 6) and is rounder (10 px, was 6) | `--zf-evo-gutter`, `--zf-evo-bubble-pad`, `.zf-evo-row.is-comment::before` in `_evo.scss` | Requested. |

Known limits of these: with the toolbar hidden, Tab still cycles through
the hidden toolbar's focus groups (`focus-manager.js` is untouched), and the
appearance and read-aloud popups keep their 41px offset.

### Full-text search

- **Whose index.** Zotero 7.1 and later keep their full-text index in
  `fulltext.sqlite` in the data folder: SQLite FTS5 tables without the
  text itself (`content=''`), the row id being Zotero's local item id. The
  text Zotero extracted is in `storage/<attachment key>/.zotero-ft-cache`.
  ZotFlow uses both and indexes nothing itself.
- **Never touching Zotero's files.** The plugin reads the bytes of
  `fulltext.sqlite` and `zotero.sqlite` (Node `fs`, desktop only) and hands
  them to a worker of its own, which opens them as in-memory, read-only
  databases (`sqlite3_deserialize`). Both are in WAL mode while Zotero
  runs: the committed frames of each `-wal` are written into the copy
  (`utils/sqlite-wal.ts`), and only in the copy are bytes 18–19 of the
  header set to rollback mode so it opens. Copies are taken again when a
  file or its `-wal` changed, checked before each search. `zotero.sqlite` is read once per copy for
  the attachments (local id → key, parent key, library) and closed.
- **Only while used.** The worker (with SQLite's WebAssembly build, from
  `@sqlite.org/sqlite-wasm`, which has FTS5; sql.js has not) is bundled
  gzipped and started when a search view opens; it stops a minute after the
  last one closed, and with the plugin. Nothing runs otherwise.
- **Searching.** The query's words as one FTS5 phrase (a prefix on the last
  word unless "whole words") finds the documents, best first (`rank`), in
  the content table and the CJK table. They are kept to the items of the
  chosen collections (read from ZotFlow's database), at most 1000. Then
  each document's text is read and checked, six at a time: case and
  whole words as asked, the text and the query in the form Zotero indexes
  (its `normalizeForSearch()`) unless "match case". Without "match case"
  a document the index finds stays listed even when the check finds no
  match; with it, those are dropped; ones whose text is not on this
  computer are listed as such. How many documents of the chosen
  collections have no entry in the index is said above the results.
- **Libraries.** Zotero's local library 1 is ZotFlow's personal library;
  groups are matched by group id. Items of libraries ZotFlow does not sync
  are not listed (they are not in any chosen collection).

### Hooks for other plugins

For kanban-evo (and other evo plugins), ZotFlow Evo tells when what a
collection holds has changed. Two ways to listen, whichever loads first:

```ts
// a workspace event (works before or after ZotFlow Evo loads)
this.registerEvent(app.workspace.on("zotflow-evo:collections-changed", (changes) => …));
// or the plugin's API (returns the function that stops it)
const off = app.plugins.plugins["zotflow-evo"]?.api?.onCollectionsChanged((changes) => …);
```

`changes` is a list of `{ libraryID, collectionKey, added, removed,
collectionChanged }`: `added` and `removed` are item keys that came into or
left the collection (top-level items only; moving an item to the trash
counts as leaving, restoring as coming back); `collectionChanged` says the
collection itself was created, renamed, moved, trashed or deleted. Only the
collection an item is directly in is named: a board that includes
sub-collections works out the parents itself. `api.version` is 1.

The news comes from the database (Dexie hooks in the worker), gathered for
250 ms, so a sync of many items is a few events. It is a hint to read again,
not a log: changes made while a listener was not there are not repeated, so
a board reads the collection when it opens. ZotFlow's database is the
IndexedDB database `zotflow-dev` (tables `items`, `collections`; see
AGENTS.md, "Database").

For Typeset Vitro (beta.21), the same `api` also hands out citation data, so
Typeset Vitro needs no Better BibTeX export:

```ts
const api = app.plugins.plugins["zotflow-evo"]?.api;
const { items, missing } = await api.getCslItems(["latour1996", "ABCD1234"]);
api.cslStylesFolder();             // vault folder with custom .csl styles, "" if none
const off = api.onSyncFinished(() => …);
```

`getCslItems` takes Pandoc citekeys as ZotFlow's citation templates write
them (an item's `citationKey`, else its Zotero item key) and returns the
stored CSL-JSON of each item with `id` set to that citekey; items synced
before CSL-JSON was pulled are fetched once (as the `citation` filter
does). Only regular, non-trashed items of the active libraries count.

### Annotation strip tab

A tab with the note strip alone ("Open annotation strip"), beside the note
being written. When the cursor rests (150 ms) on a line of a note, the
first link on that line (`[[…]]`, `![[…]]`, `[…](…)`) to a source note
(`zotero-key` and `library-id` in its frontmatter) names the item; a line
without one leaves the strip as it is, unless the note is itself a source
note. Editors inside frames (the strip's own comment editors) are not
followed, nor the strip tab. Nothing runs while no strip tab is open.

The tab is a reader view (`EvoStripView extends ZoteroReaderView`) whose
reader is told `stripOnly`: the document is loaded and kept out of sight,
and the reader's own strip shows its annotations. So everything the strip
does beside a PDF it does here; what needs the page in sight (a note "for
what is being read", the page filter, going to an entry on the page) is
left out or opens a reader instead. Its scroll position is not kept as the
attachment's reading position, and it does not count as the attachment's
reader (a reader of the same file can be open beside it; edits in either
reach the other).

Since beta.10 the tab can instead be the library's item pane
(`EvoStripPaneView`, setting "Annotation strip tab", the default): the
item's files, abstract and annotations with the colour filter, read from
the database only, so it follows at once. No editing there; a click on an
annotation opens it in a reader. The state saved with the layout is the
item shown.

### How the note strip works

- **Two modes.** As a list (the default) the strip is a column of its own,
  like the reader's annotations sidebar, and scrolls by itself. Anchored,
  every entry sits beside its place on the page and the strip moves with
  the pages. The same entries are drawn in both. Beside a snapshot there
  is only the list (`canAnchor` of the host).
- **Where it lives.** Two iframes: a pinned head (authors and year, title,
  buttons, colour filters) and the strip (`strip-host.js`). Beside a PDF they are
  inside the PDF view's own document, beside the scrolling area
  (`#viewerContainer`), which is made narrower (`strip-host-pdf.js`). In
  that document because only there can the browser move the anchored strip
  exactly with the pages (a CSS scroll-driven animation bound to
  `#viewerContainer`; moved by a scroll listener where that is
  unsupported). Iframes because the PDF view listens on its window for
  keys, pointer events, drags and copies and would treat the strip as part
  of the PDF.
- **Beside a snapshot** (`strip-host-dom.js`) the column is in the reader's
  own document at the far side, and `#split-view` gives up that width
  (`body.zf-evo-side-strip` in `_evo.scss`) — the way the reader's sidebar
  does it at the near side. Not inside the view: a snapshot view sizes its
  iframe and the page's `<html>` to the whole of its container. With a
  split view the strip stands beside both panes.
- **Who draws it.** The reader's React tree, through portals into the two
  documents. Each gets a copy of the reader's stylesheets (including the
  scoped copy of Obsidian's `app.css`) and follows the reader's theme and
  text direction (`followTheme()` in `obsidian-evo.js`; the build writes
  asymmetric paddings as `html[dir=…]` rules, so without `dir` they do not
  apply). The strip's document also loads Obsidian's `enhance.js`, as the
  reader's document does, so Obsidian's editor and markdown renderer find
  their DOM helpers there.
- **What it shows.** What Zotero stores, nothing of its own. Comments — of
  a highlight, underline, image or ink annotation, and note annotations —
  on a light grey from edge to edge of the strip, with one bar in the
  annotation's colour (beta.28; until beta.26 two bars, no grey). With "highlights" on, also
  what was marked on the page (full text), with one bar; a highlight
  without a comment is otherwise listed only while it is open. The
  document's outline as headings between them, indented by their depth
  (for a snapshot: its HTML headings, as the reader's outline tab lists
  them). As a list a heading with something under it can be folded (its
  arrow; with Alt all headings of its depth); folded, it hides everything
  up to the next heading of its depth or above (`foldEntries()`). Folding
  is per document and not kept. Markdown is stored as the plain text of
  the comment.
- **The head.** Two lines: all main creators (full names) with the year
  at the right end in tabular figures, the authors fading out before it
  when they do not fit; then the full title, bold, same size and colour
  (`<i>` in italics). Under them a row of buttons — the reader view's
  header toggles while that header is hidden, then highlights and (PDF)
  the page filter — and the colour filters (on a second line when
  narrow). The row fades in only while the pointer is over the strip;
  hidden, it keeps its room. A right-click on the title gives the
  plugin's menu (source note, open in library); authors open their notes.
- **Arrows (anchored).** With no comment in view, a small arrow at the top
  and/or bottom names the page of the nearest comment that way. They are
  drawn in the PDF view's document over the strip and take no clicks.
- **Order.** Zotero's sort index, as in Zotero's own sidebar. For a PDF
  that is page, offset in the page's text, height on the page, so
  two-column pages read in the right order; for a snapshot the number of
  characters before the place. An outline heading gets a sort index from
  its destination (`headingSortIndex()`; for a PDF once the page's text is
  read, for a snapshot all headings in one walk through the text,
  `prepareHeadings()`); a chapter that starts at the top of a page stands
  before the notes written for that page. Things with the same sort index:
  what was marked first, then notes in the order they were written
  (`compareEntries()`).
- **Writing.** A click on a highlight (in the document or in the list)
  opens a comment line for it. A note starts as a draft and becomes a
  Zotero note annotation with its first character; left empty it is
  deleted again. Alt+1 … Alt+8 set the colour of the open entry.
  Shift+Enter starts a new note right under the open entry (under a
  highlight's comment: a note of its own after the highlight). Delete or
  Backspace in the empty comment of an annotation deletes the annotation,
  as long as nothing was typed since it was opened (so emptying a comment
  with Backspace never deletes the highlight).
- **Selecting text.** A plain press on an entry's text drags it (into a
  note); with Alt held it selects the text instead, and a click that ends
  a selection does not open the entry.
- **Width.** The edge towards the document is a handle; dragging it moves
  only the strip while dragging and fits the document once at the end.
  The width is kept for every reader (`noteStripChanged`).
- **Where a new note goes (list).** A click on empty space puts it after
  the entry above the click (under a highlight, between two entries, below
  the last one). With nothing above the click (an empty list) it goes
  after the last thing listed on the page being read — beside a snapshot:
  on screen (until beta.7 also the + button). Only with nothing there
  does it get a place of its own: the start of the page (sort index
  `page|000000|n`, `pageStartSlot()`), or the paragraph in the middle of
  the screen. "After an entry" is a sort index (`sortIndexAfter()`): the
  entry's own place in the text, a little further on in the last part of
  the index — for a PDF the height field, which nothing else at that place
  uses (+64, or half the way to the next thing there, so a note can still
  be put between two); for a snapshot a few characters (+8 at most).
  Where it is stored: in a PDF against the right-hand edge of the entry's
  page, level with it; in a snapshot on the paragraph the entry begins in,
  like a note made with the reader's note tool, so its icon stands in the
  margin (`spotAfter()`).
- **Where a new note goes (anchored).** A click on an empty line stores it
  at that height (`spotAt()`).
- **Text under the page number.** The number stands in front of the first
  line and is not part of the text; the first line is indented by its
  width (`--zf-evo-indent`, measured per entry and again whenever the
  number's width changes — a number measured before the strip was laid out
  or its font arrived let the text run over it): `text-indent` for plain
  text and the editor's first line, a zero-height float for rendered
  markdown.
- **Anchored layout.** Entries sit on 20 px lines counted from the top of
  each page and keep their full height while they have room. One that
  would run into the next is cut where they meet and faded; if the next
  starts on the same line (or was pushed onto it), the first keeps up to
  two lines and the next moves below it (`layoutCards()`). The
  open entry is shown in full over the ones below. `LINE_HEIGHT` and
  `--zf-evo-line` in `_evo.scss` must agree.
- **Keys.** Outside a text box, keys pressed in the strip go to the
  reader's keyboard manager like keys pressed on the page. Anchored, the
  strip cannot scroll by itself: the wheel scrolls the pages, and the pages
  are scrolled to keep the cursor of the open comment in view.
- **Fallbacks.** If Obsidian's editor cannot be created in the strip, a
  plain text box is used; if a comment cannot be rendered as markdown, its
  text is shown. Both log a `[ZotFlow Evo]` warning to the console. If the
  strip cannot start at all it counts as hidden, which gives the comment
  popup back.

Known limits: the strip belongs to the primary view only (in a PDF no
strip in the second pane of a split view, and no comment popup there
either while the strip is on); it exists for PDFs and snapshots, EPUBs
keep the popup; beside a snapshot it is a list only; in a snapshot a note
put between an entry and a note that directly follows it can land behind
that note once the few characters of room are used up, and a later
highlight that starts within those few characters lists before the note;
Obsidian's suggestion popups (`[[`, tags) opened from the strip's editor
may appear in the wrong place, because they are positioned in Obsidian's
window from coordinates three documents deep; the list does not follow the
page being read; the outline is whatever the reader's own outline tab would
show, which for a PDF without bookmarks may be one Zotero derived from the
text; the colour filter is per reader and not kept.

### Testing the reader fork locally

`npm test` runs the layout tests. The strip was developed against a rig, not
kept in the repositories: the built reader loaded in headless Chromium with
a sample PDF or a sample web page and a stand-in for the plugin's side of
the bridge (a real CodeMirror editor created by the outer page inside the
strip, as Obsidian does). What a rig cannot show is Obsidian's own editor,
renderer and styles in the strip; that has to be looked at in Obsidian.

## Consequences of the id change

- The plugin installs to `.obsidian/plugins/zotflow-evo/`, with its own
  `data.json`. Settings from an official ZotFlow install do not carry over
  automatically.
- Command ids are `zotflow-evo:…`, so hotkeys set for the official plugin have
  to be set again.
- `obsidian://zotflow` links, the IndexedDB database and the Enhancement Pack
  folder (`zotflow-enhancement-pack`) are **not** derived from the id and are
  shared with the official plugin. Never enable both plugins at once.
- `tests/live/**` hard-code `zotflow` (`app.plugins.plugins.zotflow`,
  `enablePlugin("zotflow")`). Those live tests are not part of `npm test` and
  will not run against this fork without adjusting the id.
- The Enhancement Pack's compatibility is decided by
  `document-worker.lock.json`, not by the plugin id or version. Leave that
  file as upstream has it unless the pack is rebuilt as well.

## Releasing a build

Releases are built by GitHub Actions from a tag; nothing is built by hand.

- The built commit must be on `dev` (both release workflows check this).
- **Test build (the normal way):** write the next version, `x.y.z-beta.N`,
  into `.github/beta-version`, commit, push `dev`. The workflow builds that
  commit, creates the tag on it and publishes a prerelease with `main.js`,
  `manifest.json`, `styles.css`. Pushes to `dev` that do not touch the file
  build nothing.
- **Test build (fallback):** Actions → Beta Release → Run workflow, type the
  version. Builds the head of `dev`. The button only appears if the
  repository's default branch contains this workflow, i.e. the default branch
  is `dev`.
- Pushing an `x.y.z-beta.N` tag still works too, as upstream does it.
- The workflow sets the version in the runner; `manifest.json` and
  `package.json` keep the upstream version in the repo. A published beta
  number is never moved or reused: the workflow refuses a version whose tag
  exists on another commit, so always take the next number.
- **Stable build:** unchanged from upstream and still tag-only:
  `npm version patch|minor|major` on `dev`, push commit and tag → a *draft*
  release that has to be published by hand. The tag has to be pushed by
  someone who can push tags.
- Install with BRAT pointed at `pad-mac/zotflow-evo`.

## Taking upstream updates

Optional. An installed build keeps working until Zotero or Obsidian changes
underneath it.

1. Reader: merge `duanxianpi/obsidian-zotero-reader` `zotflow` into our
   `zotflow`, resolve, push.
2. Plugin: merge the upstream release tag (or `master`) into our `dev`.
   Expect conflicts in the files listed above; keep our side for those. The
   `reader/reader` pointer must end up on a commit of *our* reader fork that
   contains upstream's new pointer.
3. Tag a beta, test it in Obsidian, then update the table above if anything
   moved.

Upstream merges new Zotero reader versions into `zotflow` (it does not
rewrite history), so these are ordinary merges. `src/pdf/pdf-view.js` and
`src/common/reader.js` in the reader change most often; keep our hooks in
those two files as small as possible.
