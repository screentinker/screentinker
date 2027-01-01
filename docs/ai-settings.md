# AI settings: providers, model discovery and warnings

Each workspace brings its own AI endpoint: any server that speaks the OpenAI chat-completions API
(OpenAI itself, Azure OpenAI, Google Gemini, OpenRouter-style proxies, xAI, Anthropic's
OpenAI-compatible API, or a self-hosted Ollama / LM Studio). The workspace's provider bills it; the
key is stored encrypted and never returned. Workspace admins set it up; everyone else sees
"Ask your workspace admin to set up AI" where an AI feature would be.

A server on your own network that should never leave it is set up as **Local / private** instead;
see [private-ai.md](private-ai.md). Running the models yourself: [local-ai-setup.md](local-ai-setup.md).

Not sure which provider to pick? [ai-providers.md](ai-providers.md) compares them (what each can power
in ScreenTinker, cost model, where your data goes, setup), and the same comparison is in Settings > AI
under **Which AI should I use?**

## The right endpoint URL

The endpoint URL is the API's **base**: the part before `/chat/completions`, `/models` or
`/images/generations`. These are the ones that work (model names are examples checked on 2026-12-03;
[ai-providers.md](ai-providers.md) has what each provider can power and the retirement dates):

| Provider | Endpoint URL | Model names |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-6.2-astra`; images `gpt-image-2.6-sunburst`; captions `whisper-1` (until 2027-02-26) |
| Azure OpenAI | `https://<resource>.openai.azure.com/openai/v1` (Foundry: `https://<resource>.services.ai.azure.com/openai/v1`) | your **deployment** names |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-3.8-flash`; images `gemini-2.5-flash-image` |
| OpenRouter | `https://openrouter.ai/api/v1` | the maker's name first, e.g. `openai/<model>`, `anthropic/<model>` (text only) |
| xAI | `https://api.x.ai/v1` | `grok-4.7`; images `grok-imagine-image-2.0` |
| Anthropic | `https://api.anthropic.com/v1` | `claude-sonnet-5-5` (text only) |
| Atlas Cloud | `https://api.atlascloud.ai/v1` | the maker's name first, e.g. `deepseek-ai/<model>` (text only) |
| Ollama | `http://<host>:11434/v1` | `llama3.1:8b` |
| LM Studio | `http://<host>:1234/v1` | as shown in LM Studio |
| Other OpenAI-compatible proxy | the proxy's base, usually ending `/v1` | as the proxy names them, e.g. `openai/<model>` |

Not an API: `gemini.google.com`, `aistudio.google.com`, `chatgpt.com` / `chat.openai.com`,
`claude.ai`, `copilot.microsoft.com`, `grok.com`. These are the chat websites; Save says which API
URL to use instead (Copilot has no OpenAI-compatible API).

## Settings > AI

1. **Provider.** Picking one fills the endpoint URL. Azure asks for the resource name (or any URL on
   the resource) and fills the v1 address. Ollama and LM Studio default to their usual ports; on a
   hosted instance they move you to **Local / private**, where an operator allows the one host. A
   saved endpoint shows under the provider its host belongs to; nothing saved is changed by opening
   the page.
2. **API key.** One key is used for text, images and speech-to-text. Tick **Use a different key or
   endpoint for images** for a separate image server (sd.cpp, ComfyUI, or another provider). A saved
   key is only ever sent to the address it was saved for: change the host and the key has to be
   pasted again.
3. **Discovery.** As soon as a key is pasted (or **Load models** is pressed) the endpoint's models
   are listed and each one is classified (below). Each model field gets a drop-down grouped by kind
   (text models first in the text picker, image models first in the image picker), with a field
   under it to type a name the list does not have. Models are then chosen for you, and a note under
   the field says what was chosen and why:
   - an **empty** text model, or one that is really an image, speech, embedding or moderation model
     (for example `tts-1-hd`), becomes the newest general text model the endpoint offers;
   - with images **Off** and an endpoint that makes images, images are turned on with the newest
     `gpt-image-*` (then `dall-e-3`); an empty or wrong-kind image model gets the same choice;
   - a text or image model you chose that fits is kept; at most a different one is suggested.
   Nothing is saved until **Save**. Opening the page lists the models too, but never switches images
   on and never runs a Test.
4. **Test** sends one tiny real chat request ("Reply with the single word OK.") and shows either
   **Working** or the provider's own error, for example a model name it does not know or a
   parameter the model does not support. It runs by itself after a key is pasted or a model picked.
5. **Save** stores the settings and lists any warnings under the form. Warnings never block a save.
6. **Speech-to-text** (captions) uses the same endpoint and key unless **Use the same endpoint and key
   as text** is unticked.
7. **Sign layouts: Review layouts with a second AI pass** (off by default). See below. Saved by its
   own request, so it also applies when the Local / private provider is chosen.
8. **AI model speed**: **Normal (1x)**, **Slow, e.g. a local model on a CPU (2x)** or **Very slow
   (4x)**, or the instance default. See [Timeouts](#timeouts). Saved with the layout review switch,
   so it also applies to the Local / private provider.

Key fields are marked so password managers do not fill a saved login password into them.

Every "AI settings" button (Designer, Slides, Accessibility) and every "AI is not set up" notice
links here (`#/settings?section=ai`); from the Designer and Slides it opens in a new tab, so work in
the editor is not lost. People who are not workspace admins are told to ask one.


## How AI signs are laid out

The Designer's **Generate** and the slide editor's **Generate with AI** no longer ask the model for
coordinates. Models are bad at inventing percentages, and asked to, they write one big headline
and cram every other value into a single line (a scoreboard came back as "00-00" plus
"HOME | Q1 10:00 | AWAY | F 0-0"). Instead (`server/lib/ai-layout.js`):

1. **Plan.** The model splits the canvas into rows (height weights) and each row into named
   regions (width weights), one piece of information per region. For common sign types
   (scoreboard, menu board, schedule, KPI board, welcome/wayfinding, promotion, countdown) a
   starter grid picked by keywords in the prompt is offered as a hint.
2. **Fill.** The model fills each region with elements that have a role (headline, label, value,
   body, caption, item, accent), a relative size (xl/lg/md/sm), an alignment and the words. On
   slides, changing values (scores, clock, prices, times) get a named field such as
   `home_score`, which becomes the element's slot, so it can be edited or bound to a data source
   later like any other slide field.
3. **Layout.** ScreenTinker turns that into boxes: a safe margin, gutters and padding, every text
   fitted to its box from its character widths, centred by construction, and the same size for
   matching elements side by side (home and away).
4. **Check.** A built-in check fixes text that does not fit, overlaps, falls below the readable
   size or has poor contrast against what is behind it (WCAG ratios, and the size rule from
   Accessibility). What it cannot fix is reported in the generator's `layout.notes`.
5. **Review (optional).** With **Review layouts with a second AI pass** on, the model also sees
   the finished layout as JSON (boxes, sizes, colours, the check's findings) and may shorten
   words or change sizes and colours. It cannot move anything; the layout is computed and
   checked again afterwards.

Both passes are told the canvas size and orientation (the deck's shape at 1080 on its short side
for slides, 1920x1080 for the Designer) and the viewing distance and screen size: from the
request, then Settings > Accessibility, else 3 m and 55 inches.

What does not fit is left out as whole elements, least important first (captions, then accents
and body text), and listed in `layout.notes`; a text is never cut in half to meet a limit. The
Designer draws each wrapped line as its own element, so a planned design stays within 34 elements.

If the plan or the fill comes back unusable (the model answers, but not in the planned format),
generation falls back to the single prompt it used before, so nothing that worked stops working. A
press makes at most four requests to your text endpoint (plan, fill, the optional review and the
fallback), all on the workspace's own key and through the same endpoint checks.

A slow model is waited for, not sent down the old path: generation runs in the background while the
editor shows the build, so a long wait costs only time and the planned layout is the better one.
The plan gets 3 minutes and the fill 4. A plan that still runs out of time, for a sign type the
planner recognises (scoreboard, menu, schedule, stats board, countdown, promotion), goes on with that
type's starter grid; otherwise, and for a fill that runs out of time, the press ends with "took too
long" (raise **AI model speed**, or use a faster model). The review only runs when at least 45
seconds of the press are left. All of these are the 1x numbers: **AI model speed** multiplies them
(see [Timeouts](#timeouts)). Closing the page stops the request to your endpoint, and any image generation still to come
for that press. Generated text never uses hosted AI credits, which pay for
images only.

## Timeouts

Every AI timeout is multiplied by one number, the **AI model speed** (`server/lib/ai-timeout.js`):

| Call | At 1x |
|---|---|
| Sign generation: plan / fill / review / single-prompt fallback (unusable answers only) / ceiling | 180 s / 240 s / 45 s / 180 s / 10 min |
| Layered slide plan, each image generation (Designer, backgrounds, layers) | 180 s each |
| **Test** | 30 s |
| Model discovery (**Load models**, the check on Save, Local / private) | 15 s (6 s for the check on Save) |
| Local / private chat calls (starter content, suggestions) | 180 s |
| Speech-to-text (captions) | 10 min, and never longer: a slower setting does not lengthen it (below) |

At 2x a sign gets 6 minutes to plan, 8 to fill and a 20-minute ceiling; at 4x everything
is four times as long. The scale is:

1. the workspace's own choice in Settings > AI (1x, 2x or 4x), set by a workspace admin; else
2. the instance default, the environment variable `AI_TIMEOUT_SCALE` (a number, clamped to 0.5 to 6;
   for example `AI_TIMEOUT_SCALE=3` on a server whose only model runs on a CPU); else
3. 1x.

A workspace can only give its model more time. Shortening the defaults (down to 0.5x) is for the
server operator, through `AI_TIMEOUT_SCALE`. Speech-to-text is the exception: captions run in two
slots shared by the whole server, so its 10 minutes are never lengthened (the env var can still
shorten them).

On a self-hosted server the requests to your endpoint are made without Node's built-in fetch,
whose own 300-second header and body limits would otherwise end a slow local model's answer
(Ollama, LM Studio and llama.cpp send nothing until the answer is complete) whatever this setting
says. If the HTTP client does time out, that counts as a timeout: sign generation still falls back
to the single prompt. Connecting is still limited to 10 seconds, whatever the scale: a server that
is switched off or unreachable is reported at once as "could not connect" (a connection error, so
no fallback is tried against it). Redirects from your endpoint are followed, and with **Allow only
private AI** on, every redirect target is checked like the endpoint itself: a redirect to an
address outside your network is refused and nothing is sent there. Closing the page still stops the request to your
endpoint at once, whatever the scale. Hosted AI image credits are unaffected: hosted providers keep
their own timeout.

⚠️ **A proxy in front of the server has its own limit.** The hosted service runs behind Cloudflare,
which ends any single request after 100 seconds; many reverse proxies default to 60. A longer
timeout here only helps a request that is not cut off by the proxy first. Sign generation in the
Designer and the slide editor (including layered slides) runs in the background (below), so no
proxy limit applies to it. For the other AI requests (Test, model discovery, captions) on a
self-hosted server behind nginx or similar, raise its `proxy_read_timeout` too.

## Background generation

The Designer's **Generate**, the slide editor's **Generate with AI** and **Generate layers** run as
background jobs (`server/lib/ai-jobs.js`). The press is answered at once with a job id and the page
asks for the job's state every 2 seconds, so a generation that takes minutes (a layered slide, a
slow local model) is no longer lost to a proxy that ends requests at 100 seconds.

While it runs, **the sign builds itself on the canvas**: first the planned regions as faint
outlines, then the words and shapes, entering one by one, then each picture fading in over a
shimmering placeholder as it lands (for a layered slide: the background, then each object, then the
lettering). With "reduce motion" set in the operating system, everything just appears. The finished
sign then replaces the preview in place, and is applied exactly as before (Undo, the "moved on"
check and the content library refresh all work the same).

A status line says what is happening (planning, writing, images 2 of 4). **Cancel** stops the job
and every request it still had in flight to your endpoint. A design or a slide is also cancelled
when you leave the Designer or the slide editor, close or reload the tab, or switch workspace (the
page sends the cancel as it goes, with the session it started the job with), and in any case once
nobody has asked about it for 150 seconds (a crashed browser, a lost network; closing, reloading and leaving are reported by the page at once). Coming Back to the page afterwards shows "Generation cancelled": the cancel on leaving is sent even when the browser keeps the page in its back/forward cache, on purpose. A layered slide keeps
running in all of these cases, so the pictures it makes still land in the content library. The
slide editor runs one generation at a time: Generate and Generate layers are both disabled while
either runs.

Limits: at most 2 generations run at once per workspace (a third is refused with "already has 2 AI
generations running"), and the per-minute limits on each generate button still count every press.
A job belongs to the server that started it: if that server restarts, its unfinished jobs are
marked failed ("the server restarted") and should be pressed again. The server's identity for this
is kept in `ai-jobs/node-id` under `DATA_DIR`, so a container restarted on the same volume is the
same server; set `AI_NODE_ID` to a distinct value on each process if several share one `DATA_DIR`.
The Designer's pictures are kept as files in `DATA_DIR/ai-jobs/jobs/<job>/` (`AI_JOBS_DIR` moves the
folder: give it a dedicated folder, not one under the uploads or content folders; never in the database, never served by a static route) and, with the job, deleted an hour after it finishes, or as soon as it is
cancelled. A picture that cannot be kept fails the job with the actual reason (over 12 MB, the
server's disk full, no permission on the folder) rather than leaving it out of the design.

On a scale-out replica the press is forwarded to the primary like any other change, and the
replica forwards the polls to the primary too, so the job is followed where it runs.

## How models are classified

`server/lib/ai-models.js` `classifyModel(id, meta)` returns `chat`, `image`, `speech`, `embedding`,
`moderation` or `other`.

1. **What the provider says**, when it says it: `architecture.output_modalities` (OpenRouter and
   similar), Azure's `capabilities` (`chat_completion`, `embeddings`), Ollama's `capabilities` list,
   LM Studio's and Together's `type`.
2. Otherwise **the name** (any `vendor/` or `models/` prefix ignored), checked in this order:
   - moderation: `*-moderation*`, `llama-guard*`
   - other: rerankers, `*realtime*`, `sora*`, `davinci*`, `babbage*`
   - embedding: `*embed*`, `bge-*`, `e5-*`, `gte-*`, `mxbai*`
   - speech: `whisper*`, `tts*`, `*-tts*`, `*transcribe*` (not `*-audio-*`: those are chat models that also speak)
   - image: `gpt-image*`, `chatgpt-image*`, `dall-e*`, `imagen*`, `flux*`, `stable-diffusion*`, `sdxl*`, `sd_xl*` / `sd_turbo` / `sd3*`, `*-image-*` / `*-image`
   - chat: `gpt-*`, `o1` / `o3` / `o4*`, `claude*`, `gemini*`, `gemma*`, `medgemma*`, `llama*`, `qwen*`, `mistral*`, `deepseek*`, `phi*`, `grok*` and other well-known open families
3. Anything else is `other`. An `other` model is never warned about; Azure deployment names, for
   one, can be anything.

Suggested models: for text, the newest general model of the well-known families (an alias over a
dated snapshot, skipping search / audio / codex variants), or on a self-hosted server its first text
model; for images, the newest `gpt-image-*`, then `dall-e-3`, then the first image model listed.

## Warnings

Returned by `PUT /api/ai/settings` as `warnings: [{ code, field, params }]` and shown in words by
the page. The model-list checks run when the request has `check: true` (the Settings page always
sends it); the URL checks always run.

| Code | When |
|---|---|
| `not_api_site` | the endpoint is a chat website (gemini.google.com, chatgpt.com, claude.ai, copilot.microsoft.com, ...); suggests the API URL |
| `missing_api_path` | a known API host without its API path (OpenAI without `/v1`, Gemini without `/v1beta/openai`, OpenRouter without `/api/v1`, Ollama / LM Studio without `/v1`) |
| `endpoint_suffix` | the URL ends in `/chat/completions`, `/models`, `/images/generations`, ...; suggests the base |
| `azure_shape` | an Azure host not on the `/openai/v1` address |
| `url_credentials` | a saved URL still carries `user:password@` (refused on new saves; older rows can hold it) |
| `key_cleared` | the endpoint moved to another host and no key was typed: the saved key was dropped rather than sent to the new host, paste the key for it |
| `image_key_missing` / `stt_key_missing` | the text endpoint moved, and images or speech-to-text, which had no key of their own and borrowed the text key on its old host, are now on another origin with no key: give them their own key or move them too (`PUT /api/accessibility/stt` returns `stt_key_missing` and `key_cleared` the same way) |
| `models_unlisted` | the model list could not be fetched (the reason, scrubbed of any key) |
| `text_model_wrong_kind` | the text model is an image, speech, embedding or moderation model |
| `image_model_wrong_kind` | the image model is a text, speech, embedding or moderation model |
| `model_not_listed` | the endpoint's list does not contain the chosen model (with the closest name when one is close, e.g. a capital letter). `models/gemini-…` and `name:latest` count as the short name; not checked on Azure, where models are deployment names |
| `model_empty` / `image_model_empty` | no model chosen, and the endpoint offers one |
| `image_model_none_listed` | images are on, no image model is chosen, and the endpoint lists none |
| `image_endpoint_missing` | an image provider is chosen with no image endpoint URL |

## API (dashboard session, workspace admin)

- `POST /api/ai/models` `{ base_url, api_key?, which? }` returns `{ models: [id], entries: [{ id, kind }], dialect, suggested: { chat, image, speech } }`. `which: "image"` uses the saved image key. The saved key is used only when `base_url` is on the same origin it was saved for.
- `POST /api/ai/test` `{ base_url?, model?, api_key? }` (defaults: the saved settings) returns `{ ok: true, ms, reply }` or `{ ok: false, status, error }`, always HTTP 200 so the provider's words survive a proxy.
- `PUT /api/ai/settings` returns `{ ok: true, warnings }`.
- `GET /api/ai/settings` includes `warnings` about the saved URLs (no network), `layout_review`,
  `timeout_scale` (the workspace's choice, `null` for the default), `timeout_scale_default` (from
  `AI_TIMEOUT_SCALE`) and `timeout_scale_effective`.
- `PUT /api/ai/settings/layout` `{ layout_review?: true|false, timeout_scale?: 1|2|4|null }` saves
  whichever of the two is in the body (`null` returns the speed to the instance default; any other
  value is refused with 400). An empty body turns the review off, as it always did.
- `POST /api/ai/generate-slide` and `POST /api/ai/generate-design` (editor) accept optional
  `width`, `height` (slides only), `viewing_distance_m` and `screen_diagonal_in`, and
  answer with an extra `layout` object (`planned`, `archetype`, `regions`, `reviewed`, `fixes`, `dropped`, `notes`).
- `POST /api/ai/refine-slide` (editor) changes a slide that is there: `{ prompt, slide: { template, fields }, history?, selected?,
  width, height }`. `history` is a list of earlier `{ request, reply }`, `selected` the `slot`s the request means by "this". The
  answer is a list of changes, not a slide, and nothing is stored: `{ edits: [{ id, text?, x?, y?, w?, h?, size?, weight?, align?,
  color?, opacity? }], remove: [id], add: [{ kind, ... }], background?, reply, notes, count }`. `id` is an element's `slot`. The model
  gets the slide's words, positions and looks, never file ids or links, and only listed properties within their ranges come back.

### Background jobs (editor)

- `POST /api/ai/generate-design`, `/generate-slide`, `/refine-slide` or `/generate-layered` with `"async": true` in
  the body (or `?async=1`) answers `202 { job_id, status: "queued" }`. The quick checks (prompt,
  endpoint configured, editor role) still answer at once with their usual status. Without `async`
  the routes answer exactly as before. `429 { code: "too_many_jobs" }` when the workspace already
  has 2 unfinished jobs.
- `GET /api/ai/jobs/:id?since=N` returns `{ id, kind, status, progress, seq, parts, created_at,
  updated_at }`, `status` one of `queued`, `running`, `done`, `failed`, `cancelled`. `parts` are
  the live-build parts with `seq` greater than `N` (all of them without `since`); `seq` is the last
  one. `done` adds `result`, the body the synchronous route would have answered, except that each
  Designer picture is a reference, the string `ai-job-asset:<asset>`: fetch it once from the asset
  route below (the dashboard turns it into the `data:` URL the synchronous answer carries before
  applying the design). `failed` and `cancelled` add `error`, `code` and `error_status`. Each poll
  (and asset fetch) also tells the server somebody is still waiting: a design or slide job nobody
  polls for 150 seconds is cancelled (`code: "abandoned"`); a layered one is not.
  `progress` is `{ stage }`, with `stage` one of `queued`, `planning`, `filling`, `reviewing`,
  `fallback`, `images` (with `done` and `total`) and `done`.
- Parts: `{ type: "grid", regions: [{ id, x, y, w, h }] }` (percent of the canvas);
  `{ type: "elements", target: "design", background, background_image, elements }` (Designer
  elements, a picture still to come as `{ type: "image", key, x, y, width, height }`);
  `{ type: "elements", target: "slide", background_image, template, fields }` (a picture still to
  come has a `key`); `{ type: "image", key, asset | url | failed }`. A picture is never sent as
  base64 in a part: `url` is a library file (`/uploads/content/...`, layered slides) and `asset`
  is fetched from `GET /api/ai/jobs/:id/assets/:asset` with the session's bearer token (Designer).
- `DELETE /api/ai/jobs/:id` cancels: `{ id, status }`. A finished job keeps its status.
- Another workspace's job, part or asset answers 404, exactly like one that does not exist. A
  client that disconnects does not cancel a background job by itself; `DELETE` does, and so does
  no poll for 150 seconds (design and slide only).

Keys follow their host, never the other way round: an image or speech-to-text request with no key
of its own uses the text key only when its endpoint is on the text endpoint's origin, and moving
any endpoint to another host without typing a key drops the saved key for it.

`/api/ai/models`, `/api/ai/test`, `PUT /api/ai/settings` (and `/settings/layout`) and `PUT /api/accessibility/stt` are limited to 20 requests a minute each: every one of them can be a request on the workspace's own metered key.

Every request goes through the same outbound guard as generation (`endpointAllowed`, the private-AI
host rules, `lib/ai-fetch`). Keys are never returned or logged; upstream error text is scrubbed of
the key and anything key-shaped before it is shown or logged.
