# KnowMan MCP Server

[![KnowMan MCP connector](https://glama.ai/mcp/connectors/io.github.Essatt/knowman-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.Essatt/knowman-mcp)

Connect any MCP-capable AI agent — Claude Desktop, Claude Code, Cursor — to your KnowMan Knowledge Base.

A standalone stdio MCP server that talks to KnowMan's public HTTP API with a Bearer API key. It never touches the database directly, and it writes protocol messages only through the MCP transport (diagnostics go to stderr, so they cannot corrupt the stdio stream).

## Tools

| Tool | What it does | Required scopes |
| --- | --- | --- |
| `kb_research` | Retrieve selected passages from eligible Inbox and Knowledge Base items, including text from item notes. Items in the Archive, and memories whose source item is archived, are left out unless `includeArchived` is true. Returns source passages, not an answer, and not every match. Saved memories require memory access and can include the id and URL of a source item you own in another workspace where you are an active member. | `ask` |
| `kb_search` | Find, list and filter saved items. Over stdio, listing items can trigger background processing that sends eligible RSS item text to KnowMan's AI provider and writes candidate memories. Archive items are left out unless `location` is `archive`; set that only when the user explicitly asks to include archived items. Leave the query blank and omit mode or choose exact to list matching items. Ranked search returns selected matches and can miss some, especially with filters. Results can include short description snippets, including saved post text. Use kb_get_item to read saved text up to its limit, or pass content "full" to kb_get_items for longer text from several items. | `items:read` for exact mode, `search` for ranked modes; optional item lookup uses `items:read`. |
| `kb_taxonomy` | Tags, folders, sites, sources, feeds and locations with item counts, under the same filters. Archive items are not counted unless `location` is `archive`; set that only when the user explicitly asks to include archived items. | `items:read` |
| `kb_get_item` | Read one saved item by id, archived or not. Long content is cut and marked as truncated. Over stdio, reading an item can change its extraction status, queue reindexing, or retry fetching its source. A retry can replace stored content or clear an unusable capture. | `items:read` |
| `kb_get_items` | Read metadata and notes for up to 20 items, with optional item text and highlights. Items in the Archive are not read unless `includeArchived` is true; their ids are named in the notice. | `items:read` (plus `highlights:read` for `includeHighlights`) |
| `kb_highlights` | List highlights, filtered by item, text and date, with cursor paging. Highlights of items in the Archive are left out unless `includeArchived` is true. | `highlights:read` |
| `kb_recent` | List recently saved Inbox or Knowledge Base items. Items in the Archive are left out unless `includeArchived` is true. Over stdio, listing items can trigger background processing that sends eligible RSS item text to KnowMan's AI provider and writes candidate memories. | `items:read` |
| `kb_save` | Save a URL; KnowMan may fetch the page. When webhooks are enabled, creating an item can send its id, title, URL and location to your item.created webhook destinations. Re-saving can reset the saved date, move the item, or fetch it again and replace a poor capture; restoring from Trash also marks it unread. A note, if given, replaces the existing note when that separate update succeeds (blank text clears it); the result does not confirm it. A Knowledge Base request is a second step that can fail while the save succeeds. Links marked trust:'internal' can be placed in the Knowledge Base even when Inbox is requested. | `items:write` |

`kb_ask` and `kb_memories` are deprecated in favour of `kb_research`. They still work on the stdio package (0.4.0) and will be removed from it in a later release. `kb_search` is no longer deprecated: it was rebuilt as the full-library search tool (its old `query`, `limit`, `offset`, `location` and `scope` inputs still work; its result is now `{ items, page, query, notice? }`). `kb_ask` searches the whole library (Inbox and Knowledge Base) by default; its optional `scope` input narrows it to `kb` (Knowledge Base only) or `inbox` (Inbox only). With `itemId` the question is limited to that one item and `scope` is ignored. They have already left the hosted remote server, which exposes `kb_research`, `kb_search`, `kb_get_item`, `kb_get_items`, `kb_taxonomy`, `kb_highlights`, `kb_recent` and `kb_save`.

The hosted HTTP server serves saved-item text via `resources/read` at `knowman://items/<id>/content`. Each page contains up to 20,000 Unicode code points. Follow `_meta["knowman/nextUri"]` when present. Every page requires current item access.

**Archive items are read only when the user explicitly asks** (founder decision 2026-12-08). `kb_research`, `kb_search`, `kb_taxonomy`, `kb_recent`, `kb_highlights`, `kb_get_items`, `kb_ask` and `kb_memories` leave out items in the Archive, their highlights and passages, the counts of them, and (for research and the deprecated tools) memories whose source item is archived. To include them, pass `includeArchived: true` (`--include-archived` on the CLI), or `location: "archive"` for `kb_search` and `kb_taxonomy`. The filter runs inside each API query, so a page is never cut short by it. In ranked search (`keyword`, `semantic`, `hybrid`) it runs inside each ranking engine before its limit, and it does not change the paging: the exclusion alone is not a filter and does not start the 200-candidate pool. A hit archived after the search ranked it is dropped when its details are looked up. A memory is left out when any of its recorded sources is archived. A default `kb_ask` uses no entity, because a stored name or alias can come from an archived item. `kb_save` of a URL that stays in the Archive returns its id, location and outcome without the title or status; `kb_get_item` reads it when the user asks. `kb_get_item` and the item resource read one item by its id, archived or not. The REST API itself is unchanged: web, mobile, the extension and plain API-key callers see Archive items as before.

## Skills

Modern MCP clients can discover three bundled KnowMan workflows through the Skills extension: `knowman-research-ingestion`, `knowman-library-synthesis`, and `knowman-citation-verification`. Use `skills/list` and `skills/get` to discover their instructions; their fixed `SKILL.md` resources are also available through `resources/list` and `resources/read`. The hosted endpoint keeps saved-item resources private and continues to require the existing authentication and item-access checks. Legacy protocol clients keep the existing resource catalog.

## Install

`npx -y @knowman/mcp` runs the server on demand. `npm install -g @knowman/mcp` installs the `knowman-mcp` command.

Requires Node.js 22 or newer.

## Remote (hosted) server

Endpoint: `https://api.knowman.io/mcp` (Streamable HTTP, stateless, JSON responses, MCP protocol 2025-11-25). It exposes eight tools: `kb_research`, `kb_search`, `kb_get_item`, `kb_get_items`, `kb_taxonomy`, `kb_highlights`, `kb_recent` and `kb_save` (see Tools above). KnowMan is piloting in-chat features with selected accounts: for one of them the tool list also includes `kb_show_answer` and 20 feature tools (29 tools in all). They are off for every other account.

**claude.ai.** Open Settings, then Connectors, then Add custom connector, and enter `https://api.knowman.io/mcp`. Sign in with your KnowMan account when the browser opens.

**Sign in with OAuth.** The server implements OAuth 2.1 for MCP: protected resource metadata at `/.well-known/oauth-protected-resource/mcp`, authorization server metadata at `/.well-known/oauth-authorization-server`, dynamic client registration, authorization code with PKCE (S256), and rotating refresh tokens. A client that supports MCP OAuth connects from the endpoint URL alone: it opens a consent page at `app.knowman.io`, you sign in and approve, and the client receives a one-hour access token plus a refresh token. Access is limited to three scopes: `knowman.read` (search and read), `knowman.write` (save links) and the optional `knowman.highlights` (needed for `kb_highlights` and for the `includeHighlights` input of `kb_get_items`).

**Or use an API key.** Create a key in your KnowMan settings and send it as `Authorization: Bearer <key>`:

```json
{
  "mcpServers": {
    "knowman": {
      "url": "https://api.knowman.io/mcp",
      "headers": { "Authorization": "Bearer <your-key>" }
    }
  }
}
```

Claude Code: `claude mcp add --transport http knowman https://api.knowman.io/mcp --header "Authorization: Bearer <your-key>"`.

**What has been verified.** The official MCP TypeScript SDK client completes the whole OAuth flow against the live server (registration, consent, token, tool calls, refresh). We have not yet tested ChatGPT connectors or Cursor ourselves; the endpoint follows the requirements those products document, and the redirect URIs they use are allowed. If one of them fails to connect, please open an issue with the product and the error you see.

**Disconnect an app.** Open the API keys list in your KnowMan settings and delete the entry named `OAuth: <app name>`. Deleting it revokes the connection and its refresh token. Changing your password also revokes every connected app.

**Limits.** An API key or an OAuth token cannot create other API keys. Requests are rate limited per token and per IP.

## CLI

`knowman` is a second driver over the same tool registry the MCP server uses (`src/tools.ts`): every command, flag and validation rule is generated from `TOOL_DEFINITIONS` at runtime, and each command calls the exact same handler the MCP server calls for that tool. Adding a tool to the registry adds it to both surfaces — there is no separate CLI implementation to keep in sync.

```bash
npx -p @knowman/mcp knowman kb-search --query "some text" --limit 5
```

Underscore tool names work too (`kb_search` as well as `kb-search`). From this repository:

```bash
cd packages/mcp && bun run build   # produces dist/cli.js
node dist/cli.js kb-search --query "some text"
# or, without building: bun src/cli.ts kb-search --query "some text"
```

Short names work for every command: `knowman search --query "pricing" --format json`, `knowman save --url https://example.com`, `ask`, `recent`, `memories`, `get-item`.

### Sign in once: CLI and MCP share one credential

```bash
npx -p @knowman/mcp knowman login     # opens your browser, press Authorize
npx -p @knowman/mcp knowman status    # signed in? (never prints the key)
npx -p @knowman/mcp knowman logout    # revokes the saved key on the server and removes it
```

`knowman login` starts a one-shot listener on `127.0.0.1`, opens `app.knowman.io/cli-auth`, and waits. After you press **Authorize** the page mints a least-privilege `cli` key (the five scopes in the table above, 90-day expiry) and posts it to that local listener, bound to this terminal session by a random `state` (this is not PKCE: the key itself travels browser to loopback, guarded by that state, Host and Origin checks and your explicit Authorize click). The key is written to `auth.json` in your user config directory (`~/.config/knowman/`, `$XDG_CONFIG_HOME/knowman/`, `%APPDATA%\knowman\`, or `$KNOWMAN_CONFIG_DIR`) with mode `0600`, and is never printed or logged. The key's server-side id is saved next to it, so `knowman logout` revokes the key (and says plainly if it could not reach the server, in which case you remove it in Settings → Connections), and a new `knowman login` revokes the key it replaces; an account holds at most 10 keys in total.

The sign-in listener remains open for at least 180 seconds and until the first valid callback arrives. The sign-in page stops accepting approval 120 seconds after it loads, so an expired page tells you to run `knowman login` again. The `--scopes` option accepts `agent` or `read`; `agent` is the default and requests the full agent key scopes, while `read` requests only search, ask, items:read, and memories:read. Any other value is rejected before anything starts. The device name shown on the page comes from the terminal and is not verified. On supported platforms the credential file is rejected if it is group- or world-readable or belongs to another user. Windows is not supported for stored credentials yet — the file is refused there, so set `KNOWMAN_API_KEY` instead. (Migration note for the npm 0.2.1 build, an older build: if a leftover `auth.json` exists that this version refuses to read — loose file modes — its key can never be read or revoked through the CLI. Delete it — `~/.config/knowman/auth.json`, `$XDG_CONFIG_HOME/knowman/auth.json`, `%APPDATA%\knowman\auth.json`, or `$KNOWMAN_CONFIG_DIR/auth.json` — then run `knowman login` again on a supported platform, or use `KNOWMAN_API_KEY`, and revoke the old key in Settings → Connections on app.knowman.io.) Saving uses a random temporary file with mode 0600 and an atomic rename. If the key cannot be saved, the CLI revokes it and exits with a non-zero status.

**`knowman-mcp` reads the same file.** After one `knowman login`, an MCP client config needs no `KNOWMAN_API_KEY` at all. Lookup order for both surfaces: `--api-key` (CLI only), then `KNOWMAN_API_KEY`, then `auth.json`. `KNOWMAN_API_URL` / `--api-url` override the URL stored in the file. Headless machine: the browser must run on the same machine as the CLI (the listener is local; `--no-browser` only stops the CLI opening it for you and prints the URL), so on a server use `KNOWMAN_API_KEY` instead.

`--format json` prints one compact JSON document for shell pipelines; list results are wrapped as `{"results": [...]}`, so `knowman search --query "pricing strategy" --format json | jq '.results[0].title'` works. Without it, output is pretty-printed JSON (`--json` keeps the compact, unwrapped form).

Run `knowman --help` for the full generated command list, or `knowman <command> --help` for one command:

<!-- cli-help:start (generated by "bun run docs:sync"; do not edit by hand) -->
```
KnowMan CLI

Usage:
  knowman <command> [options]

Account:
  login [--web-url <url>] [--api-url <url>] [--label <name>] [--no-browser] [--scopes agent|read]
    Sign in through your browser; the credential is shared with knowman-mcp.
  logout
    Revoke the saved key on the server and remove it.
  status
    Show whether you are signed in (never prints the key).

Global flags:
  --json
  --format <json|text>   json = one compact document; lists become {"results":[...]}
  --api-url <url>
  --api-key <key>
  --help
  --version

Commands (each also works without the kb- prefix, e.g. "save", "search"):
kb-research
  Retrieve selected passages from eligible Inbox and Knowledge Base items, including text from item notes. Items in the Archive, and memories whose source item is archived, are left out unless includeArchived is true. Returns source passages, not an answer, and not every match. Saved memories require memory access and can include the id and URL of a source item you own in another workspace where you are an active member.
  --question <STRING>
  --max_passages <NUMBER> [optional]
  --include-archived <BOOLEAN> [optional]
    Set only when the user explicitly asks to include archived items.

kb-search
  Find, list and filter saved items. Over stdio, listing items can trigger background processing that sends eligible RSS item text to KnowMan's AI provider and writes candidate memories. Archive items are left out unless location is archive; set that only when the user explicitly asks to include archived items. Leave the query blank and omit mode or choose exact to list matching items. Ranked search returns selected matches and can miss some, especially with filters. Results can include short description snippets, including saved post text. Use kb_get_item to read saved text up to its limit, or pass content "full" to kb_get_items for longer text from several items.
  --query <STRING> [optional]
    Text to find. Leave empty and omit mode (or use exact) to list items. Keyword mode supports words, "exact phrase", OR, -word and NOT word.
  --mode <STRING> [optional] (one of: exact|keyword|semantic|hybrid)
    exact = filtered listing; with text, literal title or description matches come first, then the selected sort. keyword = relevance ranked full text; semantic and hybrid rank by meaning (Pro). Default: keyword with a query, exact without.
  --location <STRING> [optional] (one of: inbox|kb|archive)
    Only items in the Inbox, the Knowledge Base (kb) or the Archive. Archive items are left out unless location is archive. Set only when the user explicitly asks to include archived items.
  --scope <STRING> [optional] (one of: internal|external|all)
    'internal' = the user's own pages and documents, 'external' = saved articles, 'all' (default).
  --source-type <ARRAY> [optional]
    How items arrived: manual, extension, rss, newsletter, inbox, import.
  --tags <ARRAY> [optional]
    Tag names (case-insensitive). An unknown name is an error; kb_taxonomy lists the tags.
  --tag-ids <ARRAY> [optional]
    Tag ids from kb_taxonomy.
  --tag-mode <STRING> [optional] (one of: all|any)
    With several tags: 'all' (default) or 'any'.
  --folder <STRING> [optional]
    A folder name (case-insensitive).
  --folder-id <STRING> [optional]
    A folder id from kb_taxonomy, or 'none' for items in no folder.
  --host <ARRAY> [optional]
    Site hosts, for example arxiv.org (www. is ignored).
  --saved-after <STRING> [optional]
    Saved on or after (YYYY-MM-DD or ISO datetime).
  --saved-before <STRING> [optional]
    Saved before.
  --updated-after <STRING> [optional]
    Updated on or after.
  --updated-before <STRING> [optional]
    Updated before.
  --published-after <STRING> [optional]
    Published on or after.
  --published-before <STRING> [optional]
    Published before.
  --read-after <STRING> [optional]
    Read on or after.
  --read-before <STRING> [optional]
    Read before.
  --status <STRING> [optional] (one of: unread|reading|completed|archived)
    Reading status.
  --favorite <BOOLEAN> [optional]
    Only favourites (true) or only non-favourites (false).
  --has-highlights <BOOLEAN> [optional]
    Only items with (true) or without (false) highlights.
  --has-notes <BOOLEAN> [optional]
    Only items with (true) or without (false) notes.
  --content-category <STRING> [optional]
    Content category, for example article or video.
  --feed-id <STRING> [optional]
    Only items from this feed.
  --ids <ARRAY> [optional]
    Exact mode only: up to 20 item ids to restrict results to. An empty list applies no id filter.
  --sort <STRING> [optional] (one of: relevance|savedAt|updatedAt|publishedAt|readAt|title|readingTime)
    relevance (the only order in ranked modes, their default) or, in mode exact, savedAt (default there), updatedAt, publishedAt, readAt, title, readingTime.
  --order <STRING> [optional] (one of: asc|desc)
    Sort direction (default desc).
  --limit <NUMBER> [optional]
    Items per page, 1-100 (default 25).
  --cursor <STRING> [optional]
    Reuse a cursor with the same search and the same signed-in user (hosted) or API key (stdio).
  --offset <NUMBER> [optional]
    Ranked modes only: results to skip (prefer cursor).
  --include-total <BOOLEAN> [optional]
    Exact mode: request a total on the first page; a very large total is a lower bound.
  --fields <STRING> [optional] (one of: minimal|standard|full)
    minimal = id, title, url, host, date, location; standard adds tags, snippet, author; full adds status, folder, favourite, counts.

kb-ask
  Deprecated: use kb_research. Ask a question over the whole KnowMan library by default (Inbox and Knowledge Base; pass scope to narrow to kb or inbox), or a single item when itemId is given; returns an answer plus citations whose itemId resolves via kb_get_item. Items in the Archive, and memories whose source item is archived, are left out unless includeArchived is true. Answers specific questions with citations; may abstain on broad questions: then use kb_memories, kb_search and kb_get_item.
  --question <STRING>
    Question to ask over the KnowMan Knowledge Base.
  --item-id <STRING> [optional]
    Optional item id restricting the question.
  --project-id <STRING> [optional]
    Optional project id restricting the question.
  --scope <STRING> [optional] (one of: all|kb|inbox)
    Which part of the library to search: all (default): the whole library, Inbox and Knowledge Base; kb: Knowledge Base only; inbox: Inbox only. Ignored when itemId is given.
  --include-archived <BOOLEAN> [optional]
    Set only when the user explicitly asks to include archived items.

kb-get-item
  Read one saved item by id, archived or not. Long content is cut and marked as truncated. Over stdio, reading an item can change its extraction status, queue reindexing, or retry fetching its source. A retry can replace stored content or clear an unusable capture.
  --id <STRING>
    KnowMan item id to retrieve.

kb-get-items
  Read up to 20 saved items by id in one call: title, URL, tags and notes, plus an excerpt (default 500 characters) or the full text (up to 20,000 characters per item), and optionally their highlights (up to 50 per item; highlightsTruncated marks the rest, read them with kb_highlights). Text, highlights and notes share 60,000 characters per call. Ids that are not found are listed in missing. Items in the Archive are not read unless includeArchived is true; their ids are named in the notice.
  --ids <ARRAY>
    1-20 item ids.
  --content <STRING> [optional] (one of: none|excerpt|full)
    none = metadata only; excerpt (default, 500 characters); full (up to 20,000 per item, 60,000 per call).
  --content-chars <NUMBER> [optional]
    Characters of text per item (overrides the excerpt or full default).
  --include-highlights <BOOLEAN> [optional]
    Also return each item's highlights.
  --include-archived <BOOLEAN> [optional]
    Set only when the user explicitly asks to include archived items.

kb-taxonomy
  List the tags, folders, sites (hosts), source types, feeds and locations in the user's saved KnowMan library, each with an item count, plus the total number of matching items. Archive items are not counted unless location is archive; set that only when the user explicitly asks to include archived items. Accepts the same filters as kb_search, so the counts can be conditional (for example the tags used by Knowledge Base items saved this year). A tag or folder is listed only when at least one matching item uses it. Up to 200 values per list; a longer list is reported as truncated.
  --include <ARRAY> [optional]
    Which lists to return: tags, folders, hosts, sources, feeds, locations (default tags, folders, locations).
  --limit <NUMBER> [optional]
    Values per list, 1-200 (default 50), most used first.
  --location <STRING> [optional] (one of: inbox|kb|archive)
    Only items in the Inbox, the Knowledge Base (kb) or the Archive. Archive items are left out unless location is archive. Set only when the user explicitly asks to include archived items.
  --scope <STRING> [optional] (one of: internal|external|all)
    'internal' = the user's own pages and documents, 'external' = saved articles, 'all' (default).
  --source-type <ARRAY> [optional]
    How items arrived: manual, extension, rss, newsletter, inbox, import.
  --tags <ARRAY> [optional]
    Tag names (case-insensitive). An unknown name is an error; kb_taxonomy lists the tags.
  --tag-ids <ARRAY> [optional]
    Tag ids from kb_taxonomy.
  --tag-mode <STRING> [optional] (one of: all|any)
    With several tags: 'all' (default) or 'any'.
  --folder <STRING> [optional]
    A folder name (case-insensitive).
  --folder-id <STRING> [optional]
    A folder id from kb_taxonomy, or 'none' for items in no folder.
  --host <ARRAY> [optional]
    Site hosts, for example arxiv.org (www. is ignored).
  --saved-after <STRING> [optional]
    Saved on or after (YYYY-MM-DD or ISO datetime).
  --saved-before <STRING> [optional]
    Saved before.
  --updated-after <STRING> [optional]
    Updated on or after.
  --updated-before <STRING> [optional]
    Updated before.
  --published-after <STRING> [optional]
    Published on or after.
  --published-before <STRING> [optional]
    Published before.
  --read-after <STRING> [optional]
    Read on or after.
  --read-before <STRING> [optional]
    Read before.
  --status <STRING> [optional] (one of: unread|reading|completed|archived)
    Reading status.
  --favorite <BOOLEAN> [optional]
    Only favourites (true) or only non-favourites (false).
  --has-highlights <BOOLEAN> [optional]
    Only items with (true) or without (false) highlights.
  --has-notes <BOOLEAN> [optional]
    Only items with (true) or without (false) notes.
  --content-category <STRING> [optional]
    Content category, for example article or video.
  --feed-id <STRING> [optional]
    Only items from this feed.
  --ids <ARRAY> [optional]
    Only these item ids (max 20).

kb-highlights
  List the user's highlights in the saved KnowMan library, newest first, each with the item it belongs to. Highlights of items in the Archive are left out unless includeArchived is true. Filter by item id, by text in the highlight or its note, and by creation date. Up to 100 per page; nextCursor returns the next page.
  --item-id <STRING> [optional]
    Only highlights on this item.
  --query <STRING> [optional]
    Text inside the highlight or its note.
  --created-after <STRING> [optional]
    Created on or after (YYYY-MM-DD or ISO datetime).
  --created-before <STRING> [optional]
    Created before.
  --limit <NUMBER> [optional]
    Highlights per page, 1-100 (default 25).
  --cursor <STRING> [optional]
    nextCursor from the previous page.
  --include-archived <BOOLEAN> [optional]
    Set only when the user explicitly asks to include archived items.

kb-save
  Save a URL; KnowMan may fetch the page. When webhooks are enabled, creating an item can send its id, title, URL and location to your item.created webhook destinations. Re-saving can reset the saved date, move the item, or fetch it again and replace a poor capture; restoring from Trash also marks it unread. A note, if given, replaces the existing note when that separate update succeeds (blank text clears it); the result does not confirm it. A Knowledge Base request is a second step that can fail while the save succeeds. Links marked trust:'internal' can be placed in the Knowledge Base even when Inbox is requested.
  --url <STRING>
    URL to save into KnowMan.
  --location <STRING> [optional] (one of: inbox|kb)
    inbox = normal save placement; kb = also try to add the item to the Knowledge Base.
  --note <STRING> [optional]
    Optional note. Replaces the existing note if the separate update succeeds; blank text clears it.
  --trust <STRING> [optional] (one of: internal|external)
    Mark the saved link as the user's own knowledge ('internal' — their company docs, their own posts) rather than an outside article ('external', the default).

kb-recent
  List the user's most recently saved items, newest first (up to 100), optionally by location, scope or source type. Items in the Archive are left out unless includeArchived is true. kb_search lists and filters the whole library. Over stdio, listing items can trigger background processing that sends eligible RSS item text to KnowMan's AI provider and writes candidate memories.
  --limit <NUMBER> [optional]
    Maximum number of recent items to return.
  --offset <NUMBER> [optional]
    Number of results to skip for paging.
  --location <STRING> [optional] (one of: inbox|kb)
    Optional Inbox or Knowledge Base location filter.
  --scope <STRING> [optional] (one of: internal|external|all)
    Which knowledge to list: 'internal', 'external', or 'all' (default).
  --source-type <ARRAY> [optional]
    Optional source type filter: manual, extension, rss, newsletter, inbox, or import. Array or comma-separated string. Use sourceType:['manual','extension'] to return only the user's own saves (manual and extension saves). Defaults to all types.
  --include-archived <BOOLEAN> [optional]
    Set only when the user explicitly asks to include archived items.

kb-memories
  Deprecated: use kb_research. List saved memories (claims, decisions, playbooks) from the Knowledge Base; use kind 'playbook' to find step-by-step processes the user has taught KnowMan. Read-only. Best first stop for process, strategy and how-to questions (kind 'playbook'). Memories whose source item is in the Archive are left out unless includeArchived is true.
  --project <STRING> [optional]
    Optional project id as a UUID; project name lookup is unavailable.
  --kind <STRING> [optional] (one of: claim|decision|playbook)
    Optional memory kind: claim, decision, or playbook.
  --query <STRING> [optional]
    Optional case-insensitive title and body substring filter.
  --limit <NUMBER> [optional]
    Maximum number of memories to return.
  --offset <NUMBER> [optional]
    Number of results to skip for paging.
  --include-archived <BOOLEAN> [optional]
    Set only when the user explicitly asks to include archived items.
```
<!-- cli-help:end -->

(The block above is generated from the tool registry by `bun run docs:sync`, and a test fails if it goes stale.)

## Create an API key

1. Open [app.knowman.io](https://app.knowman.io) → **Settings → Connections**.
2. In the **Connect an AI agent** card, press **Create agent key**. It mints a key with the five scopes the tools need and shows you ready-to-paste config for each client.
3. Copy the key immediately. Keys start with `km_`, are shown exactly once, and expire after 90 days by default.

To pick scopes by hand instead, use the **API Keys** list in the same tab.

## Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "knowman": {
      "command": "npx",
      "args": ["-y", "@knowman/mcp"],
      "env": {
        "KNOWMAN_API_KEY": "km_..."
      }
    }
  }
}
```

Already ran `knowman login`? Drop the `env` block entirely; the server picks up the saved credential. Restart Claude Desktop. If it cannot resolve `npx`, give the absolute path to your Node installation's `npx` (`which npx`).

## Install in Claude Desktop

The desktop extension bundle (`.mcpb`) installs by double-click and shows the KnowMan logo. Build it first:

```
bun run pack:mcpb
```

This writes `dist/knowman.mcpb`.

1. Double-click `dist/knowman.mcpb`, or drag it into Claude Desktop under Settings → Extensions.
2. When asked, paste your KnowMan API key. Leave the API URL at its default unless KnowMan told you otherwise.

The API key is marked sensitive, so Claude Desktop stores it in the system keychain and not in a plain config file.

## Claude Code

```bash
claude mcp add knowman --env KNOWMAN_API_KEY=km_... -- npx -y @knowman/mcp
```

Or commit a project-scoped `.mcp.json`:

```json
{
  "mcpServers": {
    "knowman": {
      "command": "npx",
      "args": ["-y", "@knowman/mcp"],
      "env": {
        "KNOWMAN_API_KEY": "km_..."
      }
    }
  }
}
```

Never commit a real key — use `${KNOWMAN_API_KEY}` and export it in your shell if the file is tracked.

## Cursor

`~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (per project):

```json
{
  "mcpServers": {
    "knowman": {
      "command": "npx",
      "args": ["-y", "@knowman/mcp"],
      "env": {
        "KNOWMAN_API_KEY": "km_..."
      }
    }
  }
}
```

Then enable **knowman** under Cursor Settings → MCP.

## Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `KNOWMAN_API_KEY` | No (if you ran `knowman login`) | — | Bearer API key sent with every request; wins over the saved credential. The server exits with a message on stderr if neither exists. |
| `KNOWMAN_CONFIG_DIR` | No | `~/.config/knowman` | Directory holding the shared `auth.json`. |
| `KNOWMAN_APP_URL` | No | `https://app.knowman.io` | Web app used by `knowman login`. |
| `KNOWMAN_API_URL` | No | `https://api.knowman.io` | KnowMan public API base URL. |
| `KNOWMAN_MCP_DEBUG` | No | unset | Set to `1` for request and fallback diagnostics on stderr. |

### Blocked networks

Some ISPs (notably several Turkish carriers) do not resolve or reach `api.knowman.io`. Point the server at the direct host instead:

```json
"env": {
  "KNOWMAN_API_KEY": "km_...",
  "KNOWMAN_API_URL": "https://api-direct.knowman.io"
}
```

The direct host serves the same API with the same keys; it bypasses the CDN edge and is rate limited more tightly.

## Behaviour notes

- `kb_search`: Exact mode only: up to 20 item ids to restrict results to. An empty list applies no id filter. Exact mode: request a total on the first page; a very large total is a lower bound.
- `kb_search`: Text to find. Leave empty and omit mode (or use exact) to list items. Keyword mode supports words, "exact phrase", OR, -word and NOT word. Reuse a cursor with the same search and the same signed-in user (hosted) or API key (stdio).
- `kb_ask` returns `conversationId: null` because KnowMan API v1 exposes no conversation state.
- `kb_get_item` truncates readable content at 20,000 UTF-16 code units and reports whether truncation occurred.
- `kb_save` can place an internal link in the Knowledge Base even when Inbox is requested.
- After a successful save with location "kb", the tool attempts a separate move to Knowledge Base. A supplied note triggers another request.
- `kb_memories` sends the server's `kinds` parameter, not `kind`.
- `kb_memories` text queries request up to 100 summaries and filter title/body client-side.
- `kb_memories` with `kind: "playbook"` performs one detail lookup per returned memory.
- `kb_memories` project filtering requires a project UUID because API v1 has no project-name lookup.
- `kb_get_items` lists an archived id in the notice when `includeArchived` is false, never under `missing`: the item exists and was left out on purpose.
- `kb_highlights` leaves out an archived item's highlights even when `itemId` names it; pass `includeArchived: true` to read them.
- `kb_save` of a URL that is in the Archive and stays there returns `id`, `location`, `outcome` and `replaced` without `title` and `status`. A re-save that moves the item to the Inbox returns them.

## Verify an install

```bash
bash scripts/verify-install.sh            # the built bundle in this checkout (bun run build first)
bash scripts/verify-install.sh --from-npm # what `npx -y @knowman/mcp` installs for a real user
bash scripts/verify-install.sh mcp        # only the MCP server (or: cli)
```

Checks Node 22+, that the MCP server answers `initialize` + `tools/list` with the six `kb_*` tools, that the CLI reports a version and its commands, and whether you are signed in. It makes no KnowMan API call and prints no credential.

## Security notes

- The CLI waits up to 180 seconds for the browser callback. It exits right after a successful callback and releases the loopback port at once.
- Accepted residual risk: a second consent page for the same login that is still valid (under 120 seconds) could post its key to a local process that took the port after the CLI exited. This needs you to click Allow twice and a local attacker, who could already read the credentials file.
- The consent page expires 120 seconds after it first loads, including across the Google sign-in redirect. An expired page tells you to run `knowman login` again.
- Accepted low risk: a symlink swapped into the credentials directory between checks (directory symlink time-of-check/time-of-use). No code change.
- The credentials file is refused when it is loose (not 0600), foreign-owned, or a symlink. Its directory must be 0700 and owned by you.

## Telemetry and rate limits

Every request carries `X-KnowMan-Client` (`mcp/<version>` or `cli/<version>`) and `X-KnowMan-Tool`, so usage is attributable per surface. Agent traffic goes through the same Bearer-key path and the same rate-limit buckets as the web app and extensions; there is no exemption.

## Error messages

- Invalid or unauthorized key: `KnowMan API key rejected`
- Missing scope for the tool you called: `KnowMan API error 403: ...` — recreate the key with the scopes in the table above.
- `kb_highlights`, or `kb_get_items` with `includeHighlights`, on a key without `highlights:read`: `This KnowMan connection cannot read highlights (it lacks highlight access, highlights:read). ...` — use a key with `highlights:read`, or leave `includeHighlights` out.
- Rate limit with retry value: `rate limited, retry in N s`
- Rate limit without usable retry value: `rate limited, retry later`
- Other HTTP errors: `KnowMan API error <status>: <message>`
- Invalid successful response: `KnowMan API returned a malformed response (<status>)`

## Development

```bash
cd packages/mcp
bun test          # unit tests
bun run typecheck # tsc --noEmit
bun run build     # bundle src/index.ts -> dist/index.js (Node shebang, chmod +x)
bun run smoke     # build, then drive a real JSON-RPC initialize + tools/list over stdio
bun run inspect   # build, then validate with the official @modelcontextprotocol/inspector (needs network once)
bun run docs:sync # regenerate the CLI reference block above from the tool registry
npm pack --dry-run
```

`bun run build` bundles every dependency into `dist/index.js`, which is why the published manifest declares no runtime `dependencies`. `prepublishOnly` runs the build so a publish can never ship a stale bundle.

Contract: [`docs/decisions/2026-09-02-mcp-server-thin-slice-contract.md`](../../docs/decisions/2026-09-02-mcp-server-thin-slice-contract.md)
