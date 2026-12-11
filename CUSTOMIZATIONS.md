# Custom Feature Set

This repository combines three independently tested extensions on top of
QuantumNous/new-api commit `7c28993f6bd9e92616f3f578212577f8b7c40b45`.
The original project metadata, notices, and license files are preserved.

## Branches

- `main`: complete build containing both feature sets.
- `feature/image-resolution-billing`: image-resolution billing only.
- `feature/video-sora-cache`: Sora-compatible video relay and caching only.
- `upstream`: remote that tracks `https://github.com/QuantumNous/new-api`.

## Image-resolution billing

- Adds per-model `1K`, `2K`, and `4K` prices through the
  `ImageResolutionPrice` system option.
- Recognizes OpenAI-style and Gemini-native image resolution fields.
- Classifies decimal megapixel boundaries so standard `1920x1080` and
  `3840x2160` dimensions enter the advertised `2K` and `4K` tiers.
- Normalizes resolution and image-count aliases across top-level,
  `parameters`, `generationConfig`, `input`, and `extra_body` payloads.
- Rejects conflicting or invalid billing parameters instead of silently
  selecting a cheaper tier.
- Revalidates the converted outbound payload against the frozen pre-consume
  tier and count, including channel parameter overrides.
- Applies image count and the effective group or special user multiplier.
- Shows all resolution prices in the admin editor and public pricing views.
- Treats resolution-priced models as billable in OpenAI and Gemini model
  listing endpoints.

Billing precedence is:

```text
tiered expression > image resolution > fixed model price > token ratio
```

## Image recovery for usage logs

- Keeps the downstream image API response unchanged: URL responses still
  contain the upstream URL, and base64 responses still contain the original
  base64 payload.
- Starts a background cache job after the response has been written and the
  consume log has been recorded. Cache failures never change the API result or
  delay the customer response.
- Shows the local `/image-cache/{random_name}` URL only inside the NewAPI usage
  log details, so an image can be recovered when a downstream client misses
  the original result.
- Removes cached image files after 2 hours. The cleanup runs at startup and
  hourly, and `/data` is already persisted by the default Docker Compose file.

Optional environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `IMAGE_CACHE_DIR` | `/data/image-cache` | Local image cache directory |
| `IMAGE_CACHE_PUBLIC_BASE_URL` | system server address | Public URL base for usage-log previews |
| `IMAGE_CACHE_MAX_MB` | `50` | Maximum size of one cached image |
| `IMAGE_CACHE_DOWNLOAD_TIMEOUT_SECONDS` | `120` | Background upstream image download timeout |

## Google Nano Banana OpenAI compatibility

- Allows Google Gemini image models, including Nano Banana 2 and Nano Banana
  Pro aliases, to be called through the OpenAI `/v1/images/generations`,
  `/v1/images/edits`, and `/v1/chat/completions` interfaces.
- Converts OpenAI `size` values such as `3:4`, `4:3`, `9:16`, `16:9`, and
  portrait dimensions such as `1024x1365` into Google's
  `generationConfig.imageConfig.aspectRatio`, so the requested ratio is not
  silently reset to `1:1`.
- Accepts Google image settings in either snake_case or camelCase under
  `extra_body.google`, including `image_config`/`imageConfig`,
  `aspect_ratio`/`aspectRatio`, and `image_size`/`imageSize`.
- Accepts URL, base64, multipart, and multiple reference-image inputs and
  converts Gemini `inlineData` results to OpenAI `b64_json` results.
- Normalizes native Gemini image responses from snake_case, Markdown image URLs,
  and OpenAI-style `b64_json`/`url` payloads into standard `inlineData` parts
  for Gemini clients such as infinite-canvas frontends.
- Bridges native Gemini `generateContent` calls routed through an OpenAI channel:
  non-streaming Banana image requests use `/v1/images/generations` or
  `/v1/images/edits` with the documented OpenAI fields, while ordinary Gemini
  vision/text requests and streaming calls keep `/v1/chat/completions`.
- Normalizes the top-level image options emitted by common canvas clients
  (`resolution`, `aspectRatio`, `quality`, `n`, and `responseModalities`) into
  the native `generationConfig` shape before conversion. An explicit
  resolution always wins over the UI quality alias, so `resolution: 4k` cannot
  be downgraded by a simultaneous `quality: standard` field.
- Carries the normalized Gemini image tier and candidate count into billing
  metadata, keeping pricing aligned even when the relay reconstructs the
  request body between parsing and upstream conversion.
  Markdown images, content-item images, `message.images`, data URLs, and Images
  API payloads are converted back to Gemini `inlineData` responses.
- Derives supported Gemini aspect ratios from canvas-style `width`/`height` or
  dimension strings, preventing compatible non-square requests from falling
  back to `1:1` when a client omits `aspectRatio`.
- Gemini image generation maps OpenAI `n` to Gemini `candidateCount` (bounded by
  the shared image-count limit) so upstream models that support multiple
  candidates can return more than one image.
- Existing Imagen models continue to use the original `predict` request path;
  only Gemini `generateContent` image models use this bridge.

## Optional login Session limits

- Allows `USER_SESSION_ACTIVE_LIMIT=0` to disable the per-user active Session
  limit.
- Allows `USER_SESSION_ISSUANCE_LIMIT=0` to disable the per-user Session
  issuance limit while retaining normal Session expiry and cleanup.
- Negative and invalid values still fall back to the secure defaults.

## Sora-compatible video relay

- Adds channel type `59` for the NewAPI video task adapter.
- Supports `POST /v1/videos`, task polling, and the standard content route.
- Accepts authenticated reference-image uploads and stores them temporarily in
  `/data/video-input-cache` for JSON-only upstreams.
- Downloads completed upstream videos into `/data/video-cache` before marking
  the task successful, preventing upstream result URLs from being exposed.
- Redacts upstream URLs and provider task IDs at submission, polling, storage,
  and task-response boundaries.
- Publishes cached results as `/video-cache/{task_id}.mp4` with `HEAD` and HTTP
  Range support.
- Removes completed video files after 48 hours and input images after 12 hours.

Optional environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `VIDEO_CACHE_DIR` | `/data/video-cache` | Completed MP4 storage |
| `VIDEO_CACHE_MAX_MB` | `1024` | Maximum cached MP4 size |
| `VIDEO_CACHE_DOWNLOAD_TIMEOUT_SECONDS` | `600` | Upstream download timeout |
| `TASK_TERMINAL_ERROR_TIMEOUT_MINUTES` | `30` | Maximum age for contradictory upstream terminal-error responses before failing the task; negative disables this safeguard |
| `VIDEO_INPUT_CACHE_DIR` | `/data/video-input-cache` | Reference-image storage |
| `VIDEO_INPUT_CACHE_MAX_MB` | `20` | Maximum reference-image size |
| `VIDEO_INPUT_CACHE_PUBLIC_BASE_URL` | system server address | Public input URL base |

## Openai Video multi-reference relay

- Adds the independent `Openai Video` channel type `60` without changing the
  existing Sora, NewAPI Video, or DoubaoVideo adaptors.
- Submits JSON requests to the upstream `POST /v1/videos` endpoint and polls
  tasks through `GET /v1/videos/{task_id}`.
- Preserves ordered `images`, `videos`, and `audios` URL arrays for
  multi-reference Seedance-style generation requests.
- Accepts native `duration`, `ratio`, and `resolution` fields while translating
  OpenAI/Sora aliases such as `seconds`, `size`, and `input_reference`.
- Supports channel model mapping, for example from a downstream
  `seedance-2.0` model name to the provider's deployment name.
- Keeps provider task IDs and result URLs private. Completed videos are exposed
  through the authenticated local `/v1/videos/{task_id}/content` proxy and are
  streamed without storing the completed video on the server.
- Stores the selected multi-key credential with the private task state so
  polling and same-origin content fetches use the key that created the task.
- Does not forward the provider Bearer credential to cross-origin CDN result
  URLs.

### Seedance 2.5 profile for Openai Video

- For a 60 `Openai Video` channel, select **Seedance 2.5 (unrestricted model
  names)** in Channel Extra Settings. This activates the SD2.5 contract for
  every downstream model on that channel, so downstream model aliases are not
  restricted. Use ordinary channel model mapping to select the upstream
  deployment name.
- Existing channels retain the former name-based fallback for `video-v3`,
  `seedance-2.5`, and `sd2.5`, preserving backward compatibility.
- Accepts integer `duration` or string/integer `seconds` from 4 through 30;
  omitted duration defaults to 4 seconds.
- Enforces 720p output metadata and billing even when a client sends another
  resolution alias, while accepting the documented `auto` and fixed aspect
  ratios.
- Supports up to 30 image, 10 video, and 10 audio references. URL-based
  `input_reference` arrays are accepted; recognizable video and audio file
  extensions are classified as their corresponding media type.
- Accepts the native `content[]` contract (`text`, `image_url`, `video_url`,
  `audio_url`). When a client uses separate `videos` or `audios` arrays, the
  adaptor converts the request into the native `content[]` format required by
  the upstream.

### StarFrame profile for Openai Video

- For a type 60 `Openai Video` channel, select **StarFrame API** and configure
  the provider base URL (for example, `https://api.xzapi.vip`) plus its Bearer
  API key.
- Converts the gateway's `ratio`, top-level media arrays, and start/end frame
  aliases into StarFrame's native `aspect_ratio`, `references`, and `frames`
  request fields.
- Generates the required `client_task_id` from the gateway's stable public
  task ID when the caller does not supply one, so retries remain idempotent.
- Preserves native StarFrame `references` objects, including CH07 video/audio
  items with `url` and `durationSeconds`, and applies documented per-model
  duration, resolution, reference-count, and public-URL constraints.
- Uses the existing Openai Video polling and authenticated content-cache path
  for `GET /v1/videos/{task_id}` and `/content`.

### Veo / Omni profile for Openai Video

- For a type 60 `Openai Video` channel, select **Veo / Omni (reference_images)**
  in Channel Extra Settings for upstreams that serve `veo-3.1-lite`,
  `veo-3.1-fast`, `veo-3.1-quality`, and `omni-1.1-flash` through
  `POST /v1/videos` with `reference_images`.
- Converts gateway `images`, `start_frame_url`, and `end_frame_url` (and the
  provider-native `reference_images` strings or `{url, role}` objects) into
  plain reference URLs or `first_frame` / `last_frame` role objects, and sends
  `aspect_ratio`, `resolution`, and integer `duration`.
- Enforces the documented limits before billing: Veo is 8 seconds at
  720p/1080p; `quality` accepts frames but no reference images; Omni accepts
  4/6/8/10 seconds at 720p with up to three reference images and no frames;
  ratios are 16:9 or 9:16; frames cannot be mixed with reference images; a last
  frame requires a first frame. Video continuation (`reference_videos`) is not
  enabled yet.
- Uses the existing Openai Video polling and local `/video-cache` result path,
  so the provider's six-hour signed URL is never exposed.

## Grok Video native relay

- Adds the independent `Grok Video` channel type `63` without changing the
  existing NewAPI Video or Openai Video adaptors.
- Accepts the native Grok `POST /v1/videos` multipart contract: `model`,
  `prompt`, `aspect_ratio`, `seconds`, `resolution`, and an optional PNG
  `input_reference` file.
- Uses deterministic defaults of `16:9`, `5` seconds, and `720p` when the
  optional provider fields are omitted, so per-second and per-resolution task
  billing remain predictable.
- Polls `GET /v1/videos/{task_id}` and downloads completed results through the
  authenticated `GET /v1/videos/{task_id}/content` endpoint before a task is
  marked successful.
- Returns only the local shareable `/video-cache/{task_id}.mp4` result URL and
  retains the video under the existing 48-hour cache cleanup policy.

## MiniMax Video native relay

- Adds the independent `MiniMax Video` channel type `64` without changing the
  existing video adaptors.
- Supports the documented `POST /v1/videos` JSON and multipart contracts with
  `model`, `prompt`, `seconds`/`duration` (4-15, default 5), `size`, `audio`,
  `prompt_enhance`, `resolution`, `clarity`, `aspect_ratio`, `megapixels`, and
  `metadata.multiple`.
- Supports `mode: "first_last_frame"` for exactly two ordered reference images:
  the first image is used as the first frame and the second image as the last
  frame. This mode rejects reference videos, reference audio, and companion
  audio; two ordinary reference images without `mode` remain a normal
  multi-reference request.
- Accepts image references (`input_reference`, `image`, `images`,
  `reference_images`), video references (`reference_video`, `reference_videos`),
  video companion audio (`reference_video_audio`, `reference_video_audios`),
  and independent audio (`reference_audio`, `reference_audios`) in one request.
  JSON accepts public HTTP(S) URLs; multipart accepts the corresponding repeated
  file fields. Limits are 9 images, 3 videos, 3 companion audio files, and 3
  independent audio files per request.
- Normalizes legacy `video_urls` and `audio_urls` aliases, de-duplicates media,
  validates URL and multipart file inputs, and applies the configured SSRF
  protection before accepting a remote reference URL.
- Polls `GET /v1/videos/{task_id}` and uses the authenticated
  `/v1/videos/{task_id}/content` endpoint as the fallback cache source when the
  provider does not return a separate result URL.
- Exposes completed videos only through the local `/video-cache/{task_id}.mp4`
  URL and removes cached files after 48 hours.
- Adds a `768P` task-price entry alongside the existing video resolution
  prices. MiniMax H3's documented `0.2-0.7 MP` dimensions and `768P` aliases
  use the local `768p` price; its documented `0.98-2.0 MP` dimensions and
  `2K`/high-quality aliases use the local `1080p` price. Intermediate values
  are conservatively billed into the higher tier. This mapping is applied in
  the shared task billing resolver, so H3 requests routed through OpenAI/Sora
  compatibility channels receive the same pricing. The original provider
  quality fields are preserved in the upstream request, while the selected
  local tier is stored only in the billing snapshot.

## Build

The upstream `Dockerfile` remains unchanged. `Dockerfile.custom` uses locked
BuildKit caches and reduced Bun concurrency for lower-memory servers:

```bash
docker build -f Dockerfile.custom -t newapi-custom:full .
```

## Focused verification

```bash
go test ./relay/helper ./relay/channel/gemini ./setting/ratio_setting
go test ./relay/channel/task/newapivideo ./service ./model
go test ./relay/channel/task/openaivideo ./relay/channel/task/newapivideo ./relay/channel/task/sora
go test ./relay/channel/task/grokvideo ./service

cd web/default
bun run typecheck
bunx oxlint -c .oxlintrc.json \
  src/features/system-settings/models/image-resolution-pricing-editor.tsx \
  src/features/usage-logs/components/columns/task-logs-columns.tsx
```

Do not commit deployment `.env` files, API keys, database dumps, logs, cached
images, or cached videos. Each deployment should keep its own database and
mounted `/data` directory while using the same application image.

## Operations assistant

- Adds a floating assistant at the bottom right of every page for the root
  administrator only. It manages models through conversation: listing and
  unlisting, price changes, adopting new upstream models, and troubleshooting,
  plus usage and cost questions.
- The agent loop runs in the dashboard and calls the model through the
  session-authenticated playground endpoint, so it uses the administrator's own
  permissions and stores no credentials. The driving model is saved in the
  `ops_assistant_setting.model` option and can be switched from the panel.
- Root-only endpoints under `/api/ops_assistant` give the agent compact views:
  the model catalog (listing status, channels, prices in USD), pending upstream
  model changes, and an incident summary (relay errors by channel and model,
  failed tasks, disabled channels).
- Every write goes through `POST /api/ops_assistant/changes/preview`, which
  returns exact before/after values and warnings, and is applied by
  `POST /api/ops_assistant/changes/apply` only after the administrator presses
  Confirm on the card. The model can request previews but cannot apply.
- "Hide" only removes a model from the pricing page and model lists; "remove"
  also takes it out of its channels so it can no longer be called.
- Price edits touch only the fields sent, refuse models billed by a tiered
  expression, and warn about zero prices, tenfold jumps, and edits to a price
  type that does not actually bill.
- Relay error details in the incident summary require `ERROR_LOG_ENABLED=true`.

