# Mock APIs

`server.py` is one small Python service (standard library only) that stands in
for the paid or external APIs the plugins talk to. It runs as the `mocks`
compose service on http://localhost:18099 (container `bpt-mocks`, image
`python:3.13.16-alpine`). You can also run it directly:

```
python test-env/mocks/server.py --port 18099
```

Everything is deterministic. Replies don't depend on the clock, and ids are
fixed or counted up from a known start. State (Todoist tasks, 17TRACK
registrations, tracking poll counters) is kept in memory, so restarting the
container resets it, and so does `POST /__reset`.

## Credentials

| API | Header | Valid value | Special values |
| --- | --- | --- | --- |
| Anthropic | `x-api-key` | `test-anthropic-key` | `rate-limited` gives 429 |
| OpenAI-compatible | `Authorization: Bearer ...` | `test-openai-key` | `rate-limited` gives 429 |
| Todoist | `Authorization: Bearer ...` | `test-todoist-token` | |
| 17TRACK | `17token` | `test-17track-token` | |
| DHL | `DHL-API-Key` | `test-dhl-key` | |

Any other value gives 401 in the error shape of the real API. 429 answers carry
`retry-after: 7`.

## Meta routes

| Route | What it does |
| --- | --- |
| `GET /health` | `{"status":"ok"}` |
| `POST /__reset` | Restores the initial Todoist tasks, clears registrations and poll counters |
| `GET /__state` | Number of Todoist tasks, registered tracking numbers, poll counters per API and number |
| `POST /__ai/scripts` | Stores a scripted AI answer: `{"name", "steps"}` (see "Scripted lookups and actions") |
| `GET /__ai/requests` | The last 60 AI requests, whole: `[{at, path, provider, marker, step, tools, body}]`; `?marker=<name>` keeps those of one script |
| `GET /__ai/last` | The last AI request (404 before the first) |

`POST /__reset` also clears the scripts and the request log.

## Anthropic Messages API

`POST /anthropic/v1/messages`

- Needs `x-api-key` and `anthropic-version`. Without `anthropic-version` the
  answer is 400 `invalid_request_error`. The version value is not checked.
- 401 `{"type":"error","error":{"type":"authentication_error",...}}` for a wrong key.
- 429 `rate_limit_error` with `retry-after: 7` for the key `rate-limited`.
- 400 when `model`, `max_tokens` or `messages` is missing.
- The reply text is always
  `Mock reply. You asked: "<first 80 chars of the last user message>". This text comes from the Bulwark test mock.`
  The message id is `msg_mock0000000000000000001`, `stop_reason` is
  `end_turn`, and `usage` counts words.
- With `"stream": true` the answer is `text/event-stream` with the real event
  order: `message_start`, `content_block_start`, `ping`, four
  `content_block_delta` events (`text_delta`), `content_block_stop`,
  `message_delta` (stop reason and output tokens), `message_stop`. Each event
  has an `event:` line and a `data:` line.

## Scripted lookups and actions

A test can make either AI API call tools (lookups and actions) in a fixed
order. Register a script, then put `[[mock:<name>]]` in the message the test
types (or in the admin's standing instructions, which reach the system
prompt, for quick actions with a fixed text):

```json
{ "name": "find-invoice", "steps": [
  { "text": "Looking.", "tools": [{ "name": "search_mail", "input": { "text": "invoice" } }] },
  { "text": "Found: {{tool_results}}" }
] }
```

- The step is the number of tool-calling assistant turns after the typed
  message, so the same history always gets the same step. Past the last step
  the last one repeats; a repeated tool step ends with
  `Mock: script "<name>" has no more steps.`
- A tool step answers with `tool_use` blocks (Anthropic, `stop_reason:
  tool_use`, the input streamed as `input_json_delta` pieces) or
  `tool_calls` (OpenAI, `finish_reason: tool_calls`), streamed or not, with
  ids `toolu_mock_<step>_<i>` / `call_mock_<step>_<i>`.
- A text step may use `{{tool_results}}` (the results sent back in this
  request, one per line) and `{{last_user}}` (the typed message).
- `{"error": {"status", "type", "message"}}` answers with that error;
  `delay_ms` waits before any step, `hang` waits 60 s (Stop tests).
- A tool the request did not offer in `tools` is not called; the answer is
  `Mock: tool "<name>" was not offered.`
- Like the real Anthropic API, a request with `tool_use` or `tool_result`
  blocks but no `tools` gets 400, and so does a `tool_use` without its
  `tool_result` in the next message.
- A message without a marker gets the usual echo (of the last message the
  user typed, not of a tool result).

Tests: `python test-env/mocks/test_server.py`.

## OpenAI-compatible API

- `GET /openai/v1/models` lists `mock-gpt-small`, `mock-gpt-large` and
  `mock-gpt-reasoning`.
- `POST /openai/v1/chat/completions` returns a `chat.completion` with the same
  reply text as above (id `chatcmpl-mock0000000000001`, `finish_reason` `stop`).
  For `mock-gpt-reasoning` with `tools` it gives the 400 OpenAI gives its
  newer models there ("Function tools with reasoning_effort are not supported
  ... use /v1/responses ...").
- With `"stream": true`: `data:` chunks of `chat.completion.chunk`. First the
  role chunk, then four content chunks, then a chunk with
  `finish_reason: "stop"`, then `data: [DONE]`. With
  `"stream_options": {"include_usage": true}` a usage chunk with empty
  `choices` comes before `[DONE]`.
- 401 `{"error":{"code":"invalid_api_key",...}}` for a wrong key, 429
  `rate_limit_exceeded` with `retry-after: 7` for `rate-limited`, 400 when
  `model` or `messages` is missing.
- `POST /openai/v1/responses` (the Responses API, any model) returns a
  `response` whose `output` holds a `message` with the reply text, or with
  `"stream": true` the events `response.created`,
  `response.output_item.added`, `response.output_text.delta` (or
  `response.function_call_arguments.delta`), `...done`,
  `response.output_item.done` and `response.completed`, without `[DONE]`.
  A scripted tool step adds a `reasoning` item (`rs_mock_<step>`, with
  `encrypted_content` `enc_mock` only when `include` asks for
  `reasoning.encrypted_content`) and `function_call` items (`fc_mock_<step>_<i>`,
  `call_id` `call_mock_<step>_<i>`); the step is the number of
  `function_call_output` runs after the typed message. As at OpenAI, with
  `"store": false` a `reasoning` item sent back without `encrypted_content`
  gives 404 "Item with id ... not found". 400 when `model` or `input` is
  missing. Requests are logged with provider `openai-responses`.

## Todoist API v1

Base: `/todoist/api/v1`. Bodies may be JSON or form-encoded.

| Route | Answer |
| --- | --- |
| `GET /tasks[?project_id=]` | `{"results":[...open tasks...],"next_cursor":null}` |
| `POST /tasks` | Creates a task, returns it. 400 `ARGUMENT_MISSING` without `content` |
| `GET /tasks/{id}` | The task, or 404 |
| `POST /tasks/{id}` | Updates `content`, `description`, `priority`, `labels`, due fields; returns the task |
| `DELETE /tasks/{id}` | 204 |
| `POST /tasks/{id}/close` | 204, the task drops out of `GET /tasks` |
| `POST /tasks/{id}/reopen` | 204 |
| `GET /projects` | `Inbox` (`6Xt00000000inbox`) and `Work` (`6Xt000000000work`) |

Fixed data after a reset:

| id | content | due | priority |
| --- | --- | --- | --- |
| `6Xt0000000000001` | Review the October invoice | 2026-10-20 | 2 |
| `6Xt0000000000002` | Call Carol about the draft | 2026-10-16 | 3 |

New tasks get ids `6Xt0000000000100`, `6Xt0000000000101`, ... Due input:
`due_date` (YYYY-MM-DD), `due_datetime`, or `due_string` (`tomorrow` maps to
2026-10-15, anything else to 2026-10-14). Task objects use the v1 field names
(`checked`, `added_at`, `completed_at`, `updated_at`, `due.string`, ...).

## 17TRACK API v2.2

Base: `/17track/track/v2.2`, header `17token`. Bodies are JSON arrays of
`{"number": "..."}`.

- `POST /register`: known numbers go to `data.accepted`
  (`{"origin":1,"number":...,"carrier":...}`). An unknown number is rejected
  with code `-18019903`, and a number that is already registered with
  `-18019901`.
- `POST /gettrackinfo`: registered numbers go to `data.accepted` with a full
  `track_info` (`latest_status`, `latest_event`, `time_metrics`, `milestone`,
  `misc_info`, `tracking.providers[].events`, newest event first).
  Unregistered numbers are rejected with `-18019902`.
- A wrong token gives HTTP 401 `{"code":401,"data":{"errors":[{"code":-18010002,...}]}}`.

## DHL Shipment Tracking, Unified API

`GET /dhl/track/shipments?trackingNumber=...`, header `DHL-API-Key`.

- 200 `{"shipments":[{id, service, origin, destination, status, details, events}]}`.
  `status.statusCode` is one of `pre-transit`, `transit`, `delivered`,
  `failure`. Events are newest first.
- 404 `application/problem+json` `{"title":"No result found",...}` for
  unknown numbers, for the UPS number and for `NOTFOUND0000000001`.
- 401 `application/problem+json` for a wrong key, 400 without `trackingNumber`.
- No registration step.

## Tracking numbers

| Number | Carrier (17TRACK code) | Status |
| --- | --- | --- |
| `00340434161094042557` | DHL Paket (7041) | InTransit, 3 events (in the seeded shipping mail) |
| `1Z999AA10123456784` | UPS (100002) | Delivered, 3 events (in the seeded shipping mail); not known to the DHL API |
| `LX123456789DE` | DHL Paket (7041) | DeliveryFailure / `failure`, 5 events |
| `JJD000390007878901234` | DHL Paket (7041) | **Changes with every poll**, see below |
| `NOTFOUND0000000001` | DHL Paket (7041) | Registers fine but has no events: `NotFound` on 17TRACK, 404 on DHL |

`JJD000390007878901234` moves on each time it is fetched. 17TRACK counts
`gettrackinfo` calls and DHL counts `GET /shipments` calls, separately:

| Poll | 17TRACK `latest_status.status` | DHL `status.statusCode` | Events |
| --- | --- | --- | --- |
| 1 | InfoReceived | pre-transit | 1 |
| 2 | InTransit | transit | 3 |
| 3 | OutForDelivery | transit | 4 |
| 4 and later | Delivered | delivered | 5 |

`POST /__reset` sets the counters back to zero. `GET /__state` shows them.

## Self-hosted apps (`apps.py`)

`apps.py` stands in for Immich, Papra, LanguageTool and LibreTranslate. It
runs as the `apps-mocks` compose service on http://localhost:18098 (container
`bpt-apps-mocks`), one path prefix per app, or directly:

```
python test-env/mocks/apps.py --port 18098
```

Everything is deterministic. Uploads are kept in memory until `POST /__reset`
or a restart. `http://localhost:18098` must be in the webmail's
`PLUGIN_PROXY_PRIVATE_ORIGINS`.

| App | Where | Value |
| --- | --- | --- |
| Immich | Admin: Immich server URL | `http://localhost:18098/immich` |
| | Connect dialog: API key | `test-immich-key` (sent as `X-API-Key`) |
| Papra | Admin: Papra server URL | `http://localhost:18098/papra` |
| | Connect dialog: API key | `test-papra-token` (sent as `Authorization: Bearer`) |
| Proofreading (LanguageTool) | Admin: LanguageTool server | `http://localhost:18098/languagetool` |
| | Admin: Access token (optional) | `test-lt-token`, or leave empty |
| Translate | Webmail environment | `LIBRETRANSLATE_URL=http://localhost:18098/libretranslate`, optional `LIBRETRANSLATE_API_KEY=test-libretranslate-key` |

Set the admin server URL for Immich and Papra. The connect dialog only keeps
the origin, so without the admin URL the plugins call `/api/...` on
`http://localhost:18098` directly. The mock answers there too.

### Meta routes

| Route | What it does |
| --- | --- |
| `GET /health` | `{"status":"ok",...}` |
| `POST /__reset` | Clears Immich and Papra uploads and the request log |
| `GET /__requests` | The last 50 requests: method, path, status, headers (auth values redacted), body size |

`OPTIONS` on any path answers 204.

### Immich, `/immich/api`

Key: header `x-api-key: test-immich-key` (a bearer token with that value works
too). Without a key: 401 `{"message":"Authentication required","error":"Unauthorized","statusCode":401,...}`,
with a wrong one `"Invalid API key"`.

| Route | Answer |
| --- | --- |
| `GET /server/ping`, `/server/version`, `/server/features` | `{"res":"pong"}`, version 2.3.1, features with smart search on; no key needed |
| `GET /users/me` | Alice Example, `alice@example.org` |
| `GET /albums` | The user's own album, or with `?shared=true` the one shared with them; `assets` empty, `assetCount` set |
| `GET /albums/{id}` | The album with its `assets` (the 2.x behaviour); `?withoutAssets=true` leaves them out |
| `POST /search/metadata` | JSON `{page, size, albumIds?, originalFileName?, order?}`: newest first, file name substring match, `assets.nextPage` as a string or null |
| `POST /search/smart` | Same shape, `query` matched against keywords and file name; empty query gives 400 |
| `GET /assets/{id}` | The asset |
| `GET /assets/{id}/thumbnail?size=thumbnail\|preview\|fullsize` | PNG, 250x188 or 1440x1080 |
| `GET /assets/{id}/original` | PNG 800x600 with `Content-Disposition` |
| `POST /assets` | multipart with `assetData`, `fileCreatedAt`, `fileModifiedAt` (plus `deviceAssetId`, `deviceId`, `filename`); 201 `{"id","status":"created"}`, 200 `"duplicate"` for the same bytes again, 400 for a type that is not image or video |

Unknown asset or album ids give Immich's 400 "Not found or no ... access".

Assets, newest first: `IMG_4120.png` (sunrise lake), `IMG_4118.png` (sunset
sky), `IMG_4105.png` (meadow), `IMG_4099.png` (office floor), `IMG_4093.png`
(whiteboard), `Product_side.png`, `Product_front.png`, `Product_box.png`,
dated 2026-09-29 to 2026-10-12. Each is a different colour pattern. Ids are
`a1000000-0000-4000-8000-00000000000N`; uploads count up from `...0101`.

Albums: "Team offsite 2026" (4 photos, `c1000000-0000-4000-8000-000000000001`)
and "Product shots" (3 photos, shared, `...0002`).

### Papra, `/papra/api`

Key: `Authorization: Bearer test-papra-token`. Otherwise 401
`{"error":{"message":"Unauthorized","code":"auth.unauthorized"}}`.

| Route | Answer |
| --- | --- |
| `GET /health` | `{"isEverythingOk":true,...}`, no key needed |
| `GET /users/me` | `{"user":{...}}` |
| `GET /organizations` | `{"organizations":[...]}` |
| `GET /organizations/{org}` | `{"organization":{...}}`; an unknown org gives 403 `user.not_in_organization` |
| `GET /organizations/{org}/documents?searchQuery=&pageIndex=0&pageSize=25` | `{"documents":[...],"documentsCount":N}`, newest first; the search matches name and text |
| `GET /organizations/{org}/documents/{doc}` | `{"document":{...}}` |
| `GET /organizations/{org}/documents/{doc}/file` | The file as `application/octet-stream` with `Content-Disposition` |
| `POST /organizations/{org}/documents` | multipart field `file`; `{"document":{...}}`. The same bytes twice in one org give 409 `document.already_exists` |
| `GET /organizations/{org}/tags` | `{"tags":[...]}` |

Organizations and documents (one-page PDFs with a few lines of text, tagged):

- Example Studio (`org_mock000000000000000001`): Invoice October 2026.pdf,
  Meeting notes 2026-10-12.pdf, Office lease agreement.pdf, Insurance policy 2026.pdf
- Home (`org_mock000000000000000002`): Car service receipt.pdf, Tax return 2025.pdf

### LanguageTool, `/languagetool/v2`

No token needed. When an `Authorization` header comes, it has to be
`Bearer test-lt-token`, else 401.

- `POST /check` (form-encoded, `GET` with query works too): takes `text` or
  `data` (the annotation JSON), `language` (`auto` or a code from
  `/languages`), `preferredVariants` (only with `auto`), `level`,
  `disabledRules`, `disabledCategories`. Offsets count the markup, as in the
  real server. Answers with `software`, `warnings`, `language`
  `{name, code, detectedLanguage}`, `matches` (message, shortMessage,
  replacements, offset, length, context, sentence, type, rule with
  `category`).
- Errors as plain text with 400: missing text, missing language, unknown
  language ("... is not a language code known to LanguageTool"),
  `preferredVariants` without `auto`.
- `GET /languages`: `[{name, code, longCode}]` for the codes the plugin offers.

What it flags:

- English spelling (only with a variant such as en-US or en-GB): teh, recieve,
  recieved, seperate, definately, occured, untill, adress, tommorow
- German spelling (de-DE, de-AT, de-CH): Standart, Standarts, nähmlich,
  Addresse, Brieff, vieleicht. "Wochenende" is fine.
- Doubled words in English and German ("the the", "und und"), except had,
  that, die, das, der
- "very unique" (style, REDUNDANCY), and with `level=picky` "in order to" (style)
- Two or more spaces between words (whitespace). The plugin drops matches that
  cover only whitespace, so these don't show in the composer.

`language=auto` picks German when the text has German function words, else
English, in the variant from `preferredVariants` or en-US / de-DE.

### LibreTranslate, `/libretranslate`

Key: optional `api_key` in the body. Missing or `test-libretranslate-key` is
accepted, anything else gives 403 `{"error":"Invalid API key"}`.

- `POST /translate`: JSON or form, `{q, source, target, format, api_key?}`.
  `q` may be a list. Answers `{translatedText}` plus
  `detectedLanguage: {language, confidence}` when `source` is `auto`.
- `POST /detect`: `[{language, confidence}]`, by word lists.
- `GET /languages`: en, de, fr, es, sv, it, nl, pt, pl, each with all as targets.

Translation into English replaces the sentences it knows and leaves the rest.
When it knows none, the answer is the input with `[<target>] ` in front. Text
already in the target language comes back unchanged. Known text:

- German: Hallo, / kurze Rückfrage zu Ihrem Angebot vom Montag. / Viele Grüße
  (the seeded mail from Jana Becker), Sehr geehrte Damen und Herren, / Vielen
  Dank für Ihre Nachricht. / Die Rechnung für Oktober finden Sie im Anhang. /
  Können wir das Treffen auf Donnerstag verschieben? / Mit freundlichen Grüßen
- French: Bonjour, / Merci pour votre message. / Vous trouverez ci-joint la
  facture du mois d'octobre. / Pouvons-nous déplacer la réunion à jeudi ? /
  Cordialement
- Spanish: Hola, / Gracias por su mensaje. / Adjunto le envío la factura de
  octubre. / ¿Podemos cambiar la reunión al jueves? / Saludos cordiales
- Swedish: Hej, / Tack för ditt meddelande. / Fakturan för oktober finns i
  bilagan. / Kan vi flytta mötet till torsdag? / Med vänliga hälsningar
