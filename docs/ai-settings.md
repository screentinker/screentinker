# AI settings: providers, model discovery and warnings

Each workspace brings its own AI endpoint: any server that speaks the OpenAI chat-completions API
(OpenAI itself, Azure OpenAI, Google Gemini, OpenRouter-style proxies, xAI, Anthropic's
OpenAI-compatible API, or a self-hosted Ollama / LM Studio). The workspace's provider bills it; the
key is stored encrypted and never returned. Workspace admins set it up; everyone else sees
"Ask your workspace admin to set up AI" where an AI feature would be.

A server on your own network that should never leave it is set up as **Local / private** instead;
see [private-ai.md](private-ai.md). Running the models yourself: [local-ai-setup.md](local-ai-setup.md).

## The right endpoint URL

The endpoint URL is the API's **base**: the part before `/chat/completions`, `/models` or
`/images/generations`. These are the ones that work:

| Provider | Endpoint URL | Model names |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-5.1`, `gpt-4o-mini`; images `gpt-image-1`, `dall-e-3` |
| Azure OpenAI | `https://<resource>.openai.azure.com/openai/v1` (Foundry: `https://<resource>.services.ai.azure.com/openai/v1`) | your **deployment** names |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash`; images `imagen-4.0-generate-001` |
| OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-5.1`, `anthropic/claude-sonnet-4.5` (text only) |
| xAI | `https://api.x.ai/v1` | `grok-4`; images `grok-2-image` |
| Anthropic | `https://api.anthropic.com/v1` | `claude-sonnet-4-5` (text only) |
| Ollama | `http://<host>:11434/v1` | `llama3.1:8b` |
| LM Studio | `http://<host>:1234/v1` | as shown in LM Studio |
| Other OpenAI-compatible proxy | the proxy's base, usually ending `/v1` | as the proxy names them, e.g. `openai/gpt-5.1` |

Not an API: `gemini.google.com`, `aistudio.google.com`, `chatgpt.com` / `chat.openai.com`,
`claude.ai`, `copilot.microsoft.com`, `grok.com`. These are the chat websites; Save says which API
URL to use instead (Copilot has no OpenAI-compatible API).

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
- `GET /api/ai/settings` includes `warnings` about the saved URLs (no network).

Keys follow their host, never the other way round: an image or speech-to-text request with no key
of its own uses the text key only when its endpoint is on the text endpoint's origin, and moving
any endpoint to another host without typing a key drops the saved key for it.

`/api/ai/models`, `/api/ai/test`, `PUT /api/ai/settings` and `PUT /api/accessibility/stt` are limited to 20 requests a minute each: every one of them can be a request on the workspace's own metered key.

Every request goes through the same outbound guard as generation (`endpointAllowed`, the private-AI
host rules, `lib/ai-fetch`). Keys are never returned or logged; upstream error text is scrubbed of
the key and anything key-shaped before it is shown or logged.
