# Changelog

All notable changes to `@knowman/mcp` are listed here. Earlier releases are not recorded in this file.

## 0.4.0 (unreleased)

Changes since 0.3.3, the last version published to npm. The version is set in `package.json` and `manifest.json`. Nothing of it is published.

### Added

- Four tools for the whole library, on stdio and on the hosted server (#940).
  - `kb_search` finds, lists and filters saved items by location, folder, tags, site, source type, status, favourite, presence of highlights or notes, feed, item ids (mode `exact` only) and date ranges. It returns item metadata, can include description snippets, and carries no item body text. Without a query it defaults to mode `exact`: the complete filtered listing with cursor paging of up to 100 items per page. With a query it defaults to mode `keyword`: a ranked full-text search that supports "exact phrase", `OR` and `-word`. A total can be marked as a lower bound (`totalIsLowerBound`), in mode `exact` and in ranked search. The modes `semantic` and `hybrid` rank by meaning and need KnowMan Pro.
  - `kb_taxonomy` lists the tags, folders, sites, source types, feeds and locations of the library with item counts, under the same filters. Its total can also be marked as a lower bound.
  - `kb_get_items` reads up to 20 items by id: metadata, notes, an excerpt or the full text, and optionally their highlights. Excerpts are the default. Full-text mode is subject to per-item and per-call limits (20,000 characters per item, 60,000 per call shared with highlights and notes), and an item reports `truncated` when its text was cut.
  - `kb_highlights` lists highlights with the item each one belongs to.
- Declared output schemas (#940). `kb_search`, `kb_get_items`, `kb_taxonomy` and `kb_highlights` declare an output schema and return `structuredContent` that matches it. Their text form is a compact list.
- Output schemas for the other four hosted tools: `kb_research`, `kb_get_item`, `kb_recent` and `kb_save` declare one on stdio and on the hosted server, on both protocol revisions. `kb_get_item` now also returns `structuredContent`: the item as its JSON text shows it. The text of every tool is unchanged.
  - In these four schemas a field copied from an API response is optional and nullable, so a success never fails its own schema when a server omits a field or sends null. A field the tool sets itself is required. Unknown fields are allowed.
  - A `kb_research` success whose payload is not an object (for example `data: null`) returns an empty `structuredContent` (`{}`). Its text stays `null`.
  - `kb_ask` and `kb_memories` (deprecated, stdio only) declare no schema, as before.
- Three bundled workflow skills, served through the MCP Skills extension (#1043): `knowman-research-ingestion`, `knowman-library-synthesis` and `knowman-citation-verification`. Each is a `SKILL.md` file in the `skills` folder of the package. A modern client lists them with `skills/list` and reads them at `skill://<name>/SKILL.md`.
- `kb_recent` and `kb_memories` take an `offset` and return up to 100 rows (#884).
- `kb_save` returns the server's `outcome` and `replaced` when the server sends them (#839).
- Saved item text can be read page by page over stdio, with `resources/read` at `knowman://items/<id>/content` on the modern protocol revision (#1100). The stdio server passes the read to the hosted server with the user's API key and returns the page unchanged, with `_meta["knowman/nextUri"]` when more text follows.

### Changed

- `kb_search` is no longer deprecated (#940). It was rebuilt as the full-library search tool. Its old inputs `query`, `limit`, `offset`, `location` and `scope` still work, with these rules for `offset`: in mode `exact` a non-zero `offset` is rejected and the call pages with `cursor` instead. In ranked search (`keyword`, `semantic`, `hybrid`) it remains accepted. In mode `keyword`, and in a filtered search of any ranked mode, it skips results inside the ranked window. An unfiltered `semantic` or `hybrid` search whose meaning-based ranking ran considers one ranking window: no result page goes beyond that window, but the window itself can still be split across response pages when a page does not fit under 200 KB (`nextCursor` then returns the rest of the window). In that search a supplied non-zero `offset` is ignored, and only then does the result carry the notice that says so. Its `structuredContent` changed from `{ view: "search", results }` to `{ items, page, query }`, and it carries no item body text (it can include description snippets): read items with `kb_get_items` or `kb_get_item`.
- The stdio server answers two protocol generations (#1043). A legacy client negotiates as before. A modern client can call `server/discover` and receives the three skills.
- Archive items are read only when the user explicitly asks (founder decision 2026-12-08). `kb_search` and `kb_taxonomy` leave them out unless `location` is `archive`, so one call no longer returns Inbox, Knowledge Base and Archive together. `kb_research`, `kb_recent`, `kb_highlights`, `kb_get_items`, `kb_ask` and `kb_memories` take `includeArchived` (boolean, default false; `--include-archived` on the CLI; help text "Set only when the user explicitly asks to include archived items."). Research and Ask also leave out memories whose source item is archived, and `kb_highlights` leaves out an archived item's highlights even when `itemId` names it. Each tool sends `excludeArchived` with its REST read and the API filters inside its own query, so a page is never cut short. In ranked search the filter runs inside each ranking engine before its limit, and it changes no paging: the exclusion alone is not a filter. A hit archived after the search ranked it is dropped when its details are looked up. A memory is left out when any of its recorded sources is archived. A default `kb_ask` uses no entity, because a stored name or alias can come from an archived item. `kb_save` of a URL that stays in the Archive returns its id, location and outcome without the title and status. `kb_get_items` names the ids it left out in its notice and does not report them as missing. `kb_get_item` and the item resource read one item by id, archived or not. The REST API is unchanged for web, mobile, the extension and plain API-key callers. A ranked `kb_search` without a location is now always a filtered search, so it pages through the candidate pool (up to 200) like any search with filters. The server instructions end their coverage guidance with "Archived items stay out unless the user explicitly asks to include them."
- Debug output (`KNOWMAN_MCP_DEBUG=1`) no longer prints request URLs, item ids or error messages (#987).
- Tool descriptions say what each tool does and what a call can start (#1110, #1113). On stdio the hints say so too: `kb_get_item` carries `readOnlyHint: false` and `destructiveHint: true`, because reading an item can change its extraction status, queue reindexing or fetch its source again. `kb_search` and `kb_recent` carry `readOnlyHint: false` and `idempotentHint: false`, because listing items can start background processing.
- `kb_save` carries `destructiveHint: true` on stdio and on the hosted server (#1105). Saving a link can change an existing item.

### Security

- When the KnowMan API cannot be reached, the error shows only the API URL's origin and path (#1114). A credential embedded in a configured API URL is never printed.
- The bundled MCP SDK moves from 1.30.0 to 1.32.2, which patches published advisories (#943).

### Hosted server

Merged hosted-server changes. Production deployment is unverified: this repository does not show which commit the hosted KnowMan MCP server at `https://api.knowman.io/mcp` runs. The npm package is not affected by them.

- Saved item text can be read page by page with `resources/read` at `knowman://items/<id>/content` (#1034). Each page holds up to 20,000 Unicode code points. When more text follows, the response carries `_meta["knowman/nextUri"]`. Every page is checked against the caller's current access to the item.
- The server answers a modern protocol revision, `2026-07-28`, beside the legacy one (#999). Skills are offered on the modern revision only (#1043).
- A third optional scope, `knowman.highlights`, gates `kb_highlights` and the `includeHighlights` input of `kb_get_items` (#940, #987, #992). It has its own consent line. A call that lacks a needed scope is refused before the tool runs. The refusal is an HTTP 403 `insufficient_scope` challenge that names the scope when a refresh can restore the consented scopes, or when the client uses HTTP-level challenges. When a recognized ChatGPT connection needs fresh consent, the refusal is a tool error that carries the challenge in `_meta["mcp/www_authenticate"]` instead.
- OAuth grants are bound to their authorization server (#992).
- Client ID metadata documents (CIMD) are implemented (#992) and hardened (#1002). They stay off until `OAUTH_CIMD_ENABLED` is `true`, and the server does not advertise them.
- A cancelled MCP request now cancels the KnowMan API request behind it (#987).
- The hosted catalog has eight tools: `kb_research`, `kb_search`, `kb_get_item`, `kb_get_items`, `kb_taxonomy`, `kb_highlights`, `kb_recent` and `kb_save`.
- Hosted read tools start no background processing: a hosted item read does not enqueue priority extraction or request-time chunk recovery (#1110). A hosted search never creates or changes a search index (#1113).
- In-chat features exist for pilot accounts only (#1131). They are off for every account until `MCP_APP_FEATURES_ENABLED=true` turns them on for all. Until then only the user ids in `MCP_APP_FEATURES_USER_IDS` have them. For such an account the catalog also lists `kb_show_answer` and 20 feature tools, and the tools that draw link an app view at `ui://knowman/app.html`. A fourth optional scope, `knowman.organize`, admits their writes and their reads of folders, tags, feeds and newsletter senders. `kb_show_answer` shows an answer written by the host's own model: KnowMan checks its quotes against the saved items and stores nothing. For every other account the wire is unchanged.
- Development scripts measure how the tools compose under code mode (#1132). They are not shipped.

### Fixed

- Memory reads in `kb_research` and `kb_memories` are filtered by the user's ownership and, where a source tenant is known, active membership in that tenant or a tenant the memory was shared with (#1015). In `kb_research`, a source link is included only when the linked item passes the final access check. In `kb_memories`, the playbook detail step runs only when `kind: "playbook"` is requested. A playbook that can no longer be read is then left out of the result. When its steps cannot be loaded for another reason, the row carries `playbookStepsUnavailable: true`, and the text form marks the row as `partial`.
- The output schemas of `kb_get_item`, `kb_save` and `kb_recent` accept a location in any form the API stores it, so a success no longer fails its own schema on an unfamiliar location (#1125).

### Not changed

- `kb_ask` and `kb_memories` are still deprecated. They still work on the stdio package, and they are not on the hosted server.
- The hosted server still reports the name `knowman` and the version `1.0.0`.
- Publishing needs the founder's approval. npm still serves 0.3.3.

## 0.3.3 (2026-11-14)

### Fixed

- Same code as 0.3.2: `kb_ask` searches the whole library by default.

### Note

- Version 0.3.2 on npm carried incorrect package metadata: license `UNLICENSED`, a private repository URL and no `mcpName`. Version 0.3.3 supersedes it with the same code and corrected public metadata (MIT license, a `LICENSE` file and the `mcpName` of the MCP registry entry). It was published from the public repository `Essatt/knowman-mcp`, not from this package. This file did not record the version at the time.

## 0.3.2 (2026-11-14)

### Fixed

- `kb_ask` searched only Knowledge Base members and often abstained on questions the app answers, because it sent no `sources` field and the API then defaults to Knowledge Base only. It now sends an explicit scope: the whole library by default.

### Added

- `kb_ask` takes an optional `scope` input: `all` (default, Inbox and Knowledge Base), `kb` (Knowledge Base only) or `inbox` (Inbox only). The payload matches the web app's Ask scope. `scope` is ignored when `itemId` is given, and that case is unchanged.

### Not changed

- The API default for `POST /api/v1/ask` is unchanged. Other clients still send their own scope.
## 0.3.1 (2026-11-11)

### Removed

- Removed the MCP Apps "cards" UI bundle, including the source under `ui/`, the bundle build script, the render script, and the generated HTML module. The hosted KnowMan MCP server stopped rendering cards in its last release, so the stdio package no longer ships the bundle either.
- The last file of the old `src/ui/` module, `search-app.ts`, is removed. Its `structuredContentFor` function moved unchanged to `src/structured-content.ts`, which the public mirror also ships. The `CARDS_APP_URI` and `CLAUDE_REMOTE_UI_DOMAIN` constants are removed because nothing imported them except the removed module and its test.
- The `ui://knowman/cards.html` resource is no longer registered.
- Tools no longer send the `_meta.ui` field.
- Removed two development-only dependencies, `@modelcontextprotocol/ext-apps` and `happy-dom`. Only the removed bundle and its tests used them.

### Changed

- `manifest.json` lists all seven tools, with the three deprecated ones marked.
- Tool results still include `structuredContent` where they did before.

### Deprecated

- `kb_search`, `kb_ask` and `kb_memories` still work on the stdio package. Use `kb_research` instead. They are already gone from the hosted server, and they will be removed from this package in a later release.

### Not changed

- No tool input or output shape changed for `kb_research`, `kb_get_item`, `kb_recent` or `kb_save`.
- The package is not published by this change. Publishing needs the founder's approval.
