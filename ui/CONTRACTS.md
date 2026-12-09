# View contracts: what the app view accepts from server tools

Source of truth for types and validation: `app/contracts.ts`. `research` (features 2 and 3) is not covered here.

## Rules for every payload
- `structuredContent` = `{ "view": <name>, "v": 1, ... }`.
- **Strict.** An unknown key, a missing key or a wrong type renders nothing. Optional keys are marked `?` (omit them; do not send `null`).
- The one exception is `save.item`, which may carry extra keys.
- The server tools are in `packages/mcp/src/features/`; `packages/api/src/__tests__/mcp-remote/mcp-remote-features.test.ts` runs each one into its view.
- `save.item.location`: the view acts on `inbox` and `knowledge_base` (or `kb`); any other value shows the state with no move word.
- Dates (`date`, `savedAt`, `since`, `failed`) are display strings. The view prints them as sent ("12 Oct", "March", "yesterday").
- `confirmUrl` must be `https`, host `app.knowman.io`. Anything else makes the payload invalid.
- `url` (a source link) must be `https` or `http`.

## Features and views

| # | view | payload (besides `view`, `v`) |
|---|---|---|
| 1 | `first-run` | none |
| 4 | `reader` | `itemId, title, text, site?, date?, url?, highlights: [{start,end}], focus?: {start,end}, truncated?, offset?` |
| 5 | `highlights` | `items: [{id, text, itemId, title, site?, date?}]` |
| 6 | `highlight-done` | `text, title, itemId` |
| 7, 8, 9 | `save` | `state: "reading"\|"saved"\|"already"\|"failed", item: {id, title, location?}, since?, highlights?` |
| 10 | `keep-offer` | `title, text, remember?` |
| 11 | `remember-offer` | `text` |
| 12 | `memories` | `memories: [{id, text, date?, confirmUrl}]` |
| 13 | `inbox` | `items: [{itemId, title, site?, date?, why?}]` (unread, in order) |
| 14 | `tidy` | `suggestions: [{id, kind: "folder"\|"tag", targetId, target, items: [{itemId, title}]}]` |
| 15 | `digest` | `segments: [{type:"text", text} \| {type:"item", text, itemId, title, site?, date?}]` |
| 16 | `rule` | `sources: [{host, recent}], folders: [{id, name}], confirmUrl` (first source and folder are preselected) |
| 17 | `feeds` | `sources: [{id, title, kind: "feed"\|"newsletter", on, failed?, confirmUrl}]` |
| 18 | `export` | `count, topic?, formats: ("markdown"\|"epub"\|"obsidian")[], confirmUrl` (first format is preselected) |

`reader` offsets (`highlights`, `focus`) are UTF-16 offsets into `text`, with `0 <= start < end <= text.length`. `text` is plain text; newlines are kept. `offset` (absent = 0) is where `text` starts in the whole saved item.

An empty list renders nothing.

## App tools the view calls (app-only visibility, server-side auth)
| tool | arguments | from |
|---|---|---|
| `kb_reader_open` | `{itemId}` or `{itemId, highlightId}` | "Open" on a highlight or digest item. Must return a `reader` payload. |
| `kb_highlight_create` | `{itemId, start, end, text}` | reader selection; `start` and `end` are offsets in the whole item (`offset` added) |
| `kb_save_status` | `{itemId}` | polled every 3 s while `state: "reading"` and visible, at most 20 times. Returns a `save` payload. |
| `kb_move` | `{itemId, location: "knowledge_base"\|"inbox"\|"archive"}` | save, inbox |
| `kb_recapture` | `{itemId}` | save "Try again". Returns a `save` payload. |
| `kb_save_note` | `{itemId}` | save "Save as a note" |
| `kb_keep_answer` | `{title, text}` | keep-offer |
| `kb_remember` | `{text}` | keep-offer, remember-offer |
| `kb_apply_folder` | `{itemIds, folderId}` | tidy, `kind: "folder"` |
| `kb_apply_tags` | `{itemIds, tags}` | tidy, `kind: "tag"` |

**Result rule.** `isError: true` means failed: the view says it did not work and the word-action stays. Otherwise it is done: the view writes its own short line. Only `kb_reader_open`, `kb_save_status` and `kb_recapture` have their `structuredContent` drawn, and only when it is a valid payload of the view named above.

"Not now" and "Later" call no tool.

## Actions that open the browser instead (confirm there)
The server sends the full `confirmUrl`; the view only adds query parameters.

| view | opens | added parameters |
|---|---|---|
| `memories` "Forget" | the memory's `confirmUrl` (suggested `/memories/{id}`) | none |
| `feeds` on/off word | the source's `confirmUrl` (suggested `/feeds` or `/newsletters`) | `id`, `set=on\|off` |
| `rule` "Turn on" | `confirmUrl` | `source`, `folder` (folder id) |
| `export` "Download" | `confirmUrl` | `format` |

The web app does **not** read these parameters yet (not verified for any of them).
