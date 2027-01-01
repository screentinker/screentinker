# Which AI should I use?

ScreenTinker does not include an AI model of its own. A workspace admin connects one in
**Settings > AI**, and every AI feature uses it. This page compares the providers the Settings
picker offers, says which ScreenTinker feature needs which kind of model, and gives the setup steps
for each. The same comparison is in the app, under **Which AI should I use?** above the provider
picker (`frontend/js/lib/ai-providers.js` holds the data for both; keep them in step).

Checked on **2026-12-03** against each provider's own documentation (sources at the end). Providers
rename models and change prices every few months, so this page links to their pricing pages instead
of quoting prices, and model names are examples: after you paste a key, Settings lists the models
your key can use and picks a sensible one (see [ai-settings.md](ai-settings.md)).

## Short answers

- **Easiest:** OpenAI. One key covers slides and images, and captions until `whisper-1` shuts down
  on 2027-02-26 (see below).
- **Must stay on-site:** Ollama for text, stable-diffusion.cpp (or ComfyUI) for images, Speaches
  for captions. Nothing leaves your network. On a self-hosted server choose **Ollama** in the
  provider picker, or use **Local / private** to get the "private" badge and the organization
  policy; on a hosted server it has to be **Local / private**, and an operator must allow each of
  those servers' hosts ([private-ai.md](private-ai.md), [local-ai-setup.md](local-ai-setup.md)).
- **Already on Microsoft:** Azure OpenAI. It runs in your own Azure tenant and region.
- **No key at all:** hosted image credits, where the server offers them
  ([ai-credits.md](ai-credits.md)). Images only.
- **Free to try text:** Google Gemini's free tier (text models only; Google may use free-tier
  content to improve its products).

## What each ScreenTinker feature needs

| Feature | Model kind | Request ScreenTinker sends |
|---|---|---|
| Slides and designs from a sentence (Slides, Designer) | text (chat) | `POST {base}/chat/completions` |
| Starter sign sets ("Set up my screens with AI") | text (chat) | `POST {base}/chat/completions` |
| Translation of slides | text (chat) | `POST {base}/chat/completions` |
| AI backgrounds, layered designs | image | `POST {base}/images/generations` (or sd.cpp / ComfyUI) |
| Generated captions for videos | speech-to-text | `POST {base}/audio/transcriptions` with `response_format=vtt` |

All text features share the one text model. Images can use the same endpoint and key or a separate
one; captions likewise.

## Comparison

"Yes" means it works through the provider's OpenAI-compatible API, which is what ScreenTinker
speaks. "Depends" means it works for some deployments or servers and not others.

| Provider | Slides & text | Images | Captions | Cost model | Your data | Setup |
|---|---|---|---|---|---|---|
| OpenAI | Yes | Yes | Yes (`whisper-1`, until 2027-02-26) | Pay as you go: per token, per image, per minute. No free API tier | OpenAI cloud; API content not used for training by default, kept up to 30 days for abuse checks | Easy |
| Azure OpenAI | Yes | Yes | Depends (a whisper deployment) | Pay as you go on your Azure bill | Your own Azure tenant and region; not shared with OpenAI, not used for training | Some setup |
| Google Gemini | Yes | Yes (paid key) | No | Free tier for some text models; paid per token / per image | Google cloud; free-tier content may be used to improve Google products, paid is not | Easy |
| OpenRouter | Yes | No | No | Prepaid credits, per token at each model's price | Router to many providers; OpenRouter keeps no prompts by default, each provider has its own policy | Easy |
| xAI (Grok) | Yes | Yes | No | Pay as you go: per token, per image | xAI cloud | Easy |
| Anthropic (Claude) | Yes | No | No | Pay as you go, per token | Anthropic cloud; API content not used for training by default | Easy |
| Atlas Cloud | Yes | No | No | Pay as you go, per token | Atlas Cloud gateway to models from several makers; content may be kept up to 7 days for service delivery and is not used to train Atlas Cloud's own models without written permission; the model maker has its own terms | Easy |
| Ollama | Yes | No (add sd.cpp / ComfyUI) | No (add Speaches) | Free, open source (MIT); your hardware | On your own network | Some setup |
| LM Studio | Yes | No (add sd.cpp / ComfyUI) | No (add Speaches) | Free, including at work; your hardware | On your own computer | Some setup |
| Other OpenAI-compatible | Yes | Depends | Depends | That service's | That service's | Advanced |
| Hosted image credits | No | Yes | No | Prepaid credits from this server, per image | Prompts go to the server's image provider | None |

On a hosted ScreenTinker server, Ollama and LM Studio are reachable only through **Local / private**
after an operator allows that one host, so the in-app guide lists them only once your organization
has an allowed host (or on a self-hosted server), and suggests that host's address rather than
`localhost`. An organization with **Only allow private AI** on sees only the local options, and no
hosted credits; on a hosted server with no allowed host yet it sees none, and the guide says why.

## Setup, provider by provider

Every provider: **Settings > AI**, choose it in **Provider** (or press **Use** in the guide), paste
the key, wait for the model list, press **Test**, then **Save**.

### OpenAI

1. Create a key at <https://platform.openai.com/api-keys> and add billing.
2. Choose **OpenAI**, paste the key. Text and image models are chosen for you.
3. Captions: set the speech-to-text model to `whisper-1`. ScreenTinker asks for WebVTT captions
   (`response_format=vtt`). OpenAI's transcription reference lists `vtt` among the formats but says
   supported formats depend on the model, and its `gpt-4o-transcribe` models return JSON only, so
   use `whisper-1`. OpenAI's deprecations page shuts down `whisper-1`, `gpt-4o-transcribe` and
   `gpt-4o-mini-transcribe` on **26 February 2027**, naming `gpt-transcribe` (or
   `gpt-live-transcribe`) as the replacement. We have not yet confirmed that `gpt-transcribe`
   returns WebVTT, so until we have, Speaches (below) is the safe fallback for captions after that
   date.
4. Image models (`gpt-image-*`) may require OpenAI's API organization verification first. On
   OpenAI's own API, `gpt-image-2` shuts down on **10 February 2027** (replacements
   `gpt-image-2.6-sunburst` / `gpt-image-2.6-flare`), and `gpt-image-1` and `dall-e-3` are already
   retired; choose a current model from the list Settings shows.

Examples (2026-12-03): text `gpt-6.2-astra`, images `gpt-image-2.6-sunburst`, captions `whisper-1`.

### Azure OpenAI

1. In the Azure portal or Azure AI Foundry, create an Azure OpenAI (or Foundry) resource in the
   region you need, and **deploy** a chat model. For images, also deploy an image model
   (GPT-Image-2.5 Sunburst / Flare and GPT-Image-2 need no access request; `gpt-image-1` and
   `gpt-image-1.5` are limited access). Azure retires models on its own schedule, separate from
   OpenAI's (OpenAI's own API shuts `gpt-image-2` down on 10 February 2027), so prefer a 2.5 model
   and check Azure's model retirement page.
   For captions, deploy a Whisper model where your region offers it.
2. Copy a key from the resource's **Keys and Endpoint** page.
3. Choose **Azure OpenAI**, type the resource name (or paste any URL on it): the address becomes
   `https://<resource>.openai.azure.com/openai/v1`.
4. Model names are your **deployment names**, not the model family names.

A "Global" or "Data zone" deployment may process prompts outside the resource's own region;
choose a standard regional deployment if data residency matters.

### Google Gemini

1. Create a key at <https://aistudio.google.com/apikey>.
2. Choose **Google Gemini**, paste the key.
3. Images (`gemini-2.5-flash-image`, `gemini-3-pro-image-preview`) work through the same address
   but are not on the free tier.
4. No captions: Gemini's OpenAI-compatible API has no transcription endpoint. Use another provider
   or Speaches for captions.

Examples: text `gemini-3.8-flash`, images `gemini-2.5-flash-image`.

### OpenRouter

1. Create a key at <https://openrouter.ai/keys> and buy credits.
2. Choose **OpenRouter**, paste the key. Model names carry the maker, e.g. `anthropic/...`.
3. OpenRouter's image models use its own `/api/v1/images` API, not `/images/generations`, so turn
   on a separate image endpoint (another provider, sd.cpp or ComfyUI) for images.
4. In OpenRouter's privacy settings you can restrict requests to zero-data-retention providers.

### xAI (Grok)

1. Create a key at <https://console.x.ai/>.
2. Choose **xAI (Grok)**, paste the key. Images use Grok Imagine on the same address.

Examples: text `grok-4.7`, images `grok-imagine-image-2.0`.

### Anthropic (Claude)

1. Create a key at <https://platform.claude.com/settings/keys>.
2. Choose **Anthropic**, paste the key.
3. Anthropic describes its OpenAI-compatible API as mainly for testing and comparing models rather
   than a long-term production path. ScreenTinker only uses chat completions there, which it
   supports. No images or captions: add a separate image endpoint if you want images.

Example: `claude-sonnet-5-5`.

### Atlas Cloud

1. Create a key at <https://console.atlascloud.ai/api-keys>.
2. Choose **Atlas Cloud**, paste the key. Model names carry the maker, e.g. `deepseek-ai/...`; Settings lists the models your key can use.
3. ScreenTinker uses it for text only; turn on a separate image endpoint for images.

### Ollama (on your own hardware)

1. Install Ollama (<https://ollama.com/download>) on a machine with a graphics card if you can,
   and pull a model: `ollama pull llama3.1:8b`.
2. Self-hosted ScreenTinker: choose **Ollama**; the address defaults to
   `http://localhost:11434/v1` (change the host if Ollama runs on another machine).
   Hosted ScreenTinker: use **Local / private**, where an operator allows the host.
3. Full walkthrough including images with stable-diffusion.cpp: [local-ai-setup.md](local-ai-setup.md).

### LM Studio

1. Install LM Studio (<https://lmstudio.ai/download>), download a model and start the local server
   (Developer tab). LM Studio has been free for work use since July 2025.
2. Choose **LM Studio**; the address defaults to `http://localhost:1234/v1`.

### Images and captions on your own hardware

- **stable-diffusion.cpp** (MIT): a small image server; choose **stable-diffusion.cpp** under
  Images. See [local-ai-setup.md](local-ai-setup.md).
- **ComfyUI** (GPL-3.0, runs as its own separate server): choose **ComfyUI** under Images.
- **Speaches** (MIT, faster-whisper): an OpenAI-compatible speech-to-text server. Untick
  **Use the same endpoint and key** under Speech-to-text and enter its address, e.g.
  `http://speaches.lan:8000/v1`.

### Other OpenAI-compatible

Any server that speaks the OpenAI API: vLLM, LocalAI, LiteLLM, a company AI gateway. Enter its
base address (usually ending `/v1`). Whether images and captions work depends on that server: it
needs `/images/generations` for images and `/audio/transcriptions` answering WebVTT for captions.
For example Groq offers Whisper models, but its documentation lists only `json`, `verbose_json`
and `text` responses, not the `vtt` ScreenTinker asks for.

## Sources (checked 2026-12-03)

- OpenAI models: <https://developers.openai.com/api/docs/models>; speech-to-text (whisper-1
  deprecation, timestamp support): <https://developers.openai.com/api/docs/guides/speech-to-text>;
  image generation and organization verification:
  <https://developers.openai.com/api/docs/guides/image-generation>; pricing:
  <https://developers.openai.com/api/docs/pricing>; data use: <https://openai.com/enterprise-privacy/>;
  deprecations (whisper-1 / gpt-4o-transcribe 2027-02-26, gpt-image-2 2027-02-10):
  <https://developers.openai.com/api/docs/deprecations>; transcription formats:
  <https://developers.openai.com/api/reference/resources/audio>
- Azure OpenAI image generation (models, access requests, v1 endpoint):
  <https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/dall-e>; data privacy:
  <https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy>; pricing:
  <https://azure.microsoft.com/en-us/pricing/details/azure-openai/>
- Gemini OpenAI compatibility (chat, images, models, audio via chat only):
  <https://aistudio.google.com/docs/openai>; pricing and free tier data use:
  <https://aistudio.google.com/docs/pricing>
- OpenRouter image generation API: <https://openrouter.ai/docs/features/multimodal/image-generation>;
  data collection: <https://openrouter.ai/docs/guides/privacy/data-collection>; pricing:
  <https://openrouter.ai/pricing>
- xAI image generation: <https://docs.grok.com/docs/guides/image-generations>; models and
  pricing: <https://docs.grok.com/developers/models>
- Atlas Cloud: docs <https://www.atlascloud.ai/docs>; pricing <https://www.atlascloud.ai/pricing>;
  data retention: <https://www.atlascloud.ai/data-retention>
- Anthropic OpenAI SDK compatibility: <https://platform.claude.com/docs/en/api/openai-sdk>;
  training on API data:
  <https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training>; pricing:
  <https://claude.com/pricing>
- Ollama OpenAI compatibility: <https://docs.ollama.com/api/openai-compatibility>
- LM Studio OpenAI compatibility: <https://lmstudio.ai/docs/developer/openai-compat>; free for work:
  <https://lmstudio.ai/blog/free-for-work>
- Groq speech-to-text: <https://console.groq.com/docs/speech-to-text>
- Speaches: <https://speaches.ai/>, <https://github.com/speaches-ai/speaches> (MIT);
  stable-diffusion.cpp: <https://github.com/leejet/stable-diffusion.cpp> (MIT);
  ComfyUI: <https://github.com/Comfy-Org/ComfyUI> (GPL-3.0)
