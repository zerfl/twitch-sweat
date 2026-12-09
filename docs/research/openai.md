# OpenAI SDK and Cloudflare Images

Verified 2026-12-09: `openai` **7.71.0** against its installed `.d.ts` (snippets typecheck; no live calls made). Cloudflare endpoints against the current API reference pages. The old bot's working calls are at `git show 964580a:src/utils/OpenAIManager.ts` and `.../CloudflareUploader.ts`.

## Client

```ts
import OpenAI from 'openai';

const client = new OpenAI({
	apiKey,
	baseURL: gatewayUrl || undefined, // CLOUDFLARE_AI_GATEWAY; undefined -> https://api.openai.com/v1
	maxRetries: 0, // SDK default is 2 hidden retries of 408/409/429/5xx and connection errors
	timeout: 120_000, // ms; SDK default is 10 minutes
});
```

- Decide `maxRetries` deliberately: with the default, one "Attempt" can silently be three image requests, which bypasses the images-per-minute queue and distorts per-stage durations. `0` keeps the Attempt/Retry accounting in the core.
- `new OpenAI()` also reads `OPENAI_API_KEY` and `OPENAI_BASE_URL` from the environment when options are omitted; pass both explicitly from the zod config.
- Cloudflare AI Gateway base URL: `https://gateway.ai.cloudflare.com/v1/{account_id}/{gateway_id}/openai` (replaces `https://api.openai.com/v1`). The docs page lists chat completions and responses explicitly; `images/generations` is not listed there, but the old bot sent both through the same gateway URL. An authenticated gateway additionally needs `defaultHeaders: { 'cf-aig-authorization': 'Bearer <token>' }` (no env var for that exists today).

## Text call (Responses API)

```ts
const res = await client.responses.create({
	model, // OPENAI_MODEL
	instructions, // system-level text from the prompt builder
	input, // string, or an array of { role, content } items
	max_output_tokens: 800,
	store: false,
});
if (res.error) throw new Error(`${res.error.code}: ${res.error.message}`);
if (res.status === 'incomplete') throw new Error(`incomplete: ${res.incomplete_details?.reason}`);
const text = res.output_text; // SDK convenience: all output text concatenated; '' when none
```

- `res.model` is the resolved model name (store it on the Attempt).
- `res.usage` (optional): `input_tokens`, `output_tokens`, `total_tokens`, `input_tokens_details.cached_tokens`, `output_tokens_details.reasoning_tokens`.
- `res.status`: `'completed' | 'failed' | 'in_progress' | 'cancelled' | 'queued' | 'incomplete'`. `incomplete_details.reason`: `'max_output_tokens' | 'max_messages' | 'content_filter' | 'steered'`.
- With a reasoning model, reasoning tokens count against `max_output_tokens`; too low a cap yields `incomplete` with empty `output_text`. The old bot used 400 with `temperature: 1`; whether `OPENAI_MODEL` accepts `temperature` depends on the model (reasoning models reject it), so leave it out unless needed. Not verified against the configured model.
- A refusal is an output content part of type `refusal` and leaves `output_text` empty: treat empty text as a failed text stage.
- No structured output is needed (spec), so no `zodTextFormat` / `responses.parse`.

## Image call

```ts
const res = await client.images.generate({
	model, // OPENAI_IMAGE_MODEL, 'gpt-image-2' today
	prompt, // max 32000 chars
	size: '1024x1024',
	quality: 'medium',
	background: 'opaque',
	n: 1,
});
const b64 = res.data?.[0]?.b64_json;
if (!b64) throw new Error('no image data');
const png = Buffer.from(b64, 'base64');
```

These are the values the old bot used. Parameter types in 7.71.0:

| Param           | Values                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `size`          | `'1024x1024' \| '1536x1024' \| '1024x1536' \| 'auto'`; `gpt-image-2` also takes any `WIDTHxHEIGHT` with both divisible by 16 and aspect between 1:3 and 3:1 |
| `quality`       | `'low' \| 'medium' \| 'high' \| 'auto'` (`'xhigh'`/`'max'` only on the 2.5 models)                                                                          |
| `background`    | `'opaque' \| 'transparent' \| 'auto'` (transparent on `gpt-image-2` is "in preview")                                                                        |
| `output_format` | `'png'` (default) `\| 'webp' \| 'jpeg'`; `output_compression` 0-100 for webp/jpeg                                                                           |
| `moderation`    | `'auto'` (default) `\| 'low'`                                                                                                                               |
| `n`             | 1-10                                                                                                                                                        |

- GPT image models **always return base64**: `data[0].b64_json`. `response_format` and `url` are legacy; do not send `response_format`, and there is no URL branch to handle.
- `res.usage` (optional): `input_tokens`, `output_tokens`, `total_tokens`, `input_tokens_details: { text_tokens, image_tokens }`, optional `output_tokens_details: { text_tokens, image_tokens }`.
- The response echoes `size`, `quality`, `background`, `output_format`; it has **no `model` field**, so record the configured model name.
- `data[0].revised_prompt` is typed but was a DALL-E 3 feature; do not rely on it.
- Without `stream: true` the return type is `ImagesResponse` directly (the old code's cast is unnecessary).
- Typed model names also include `gpt-image-2.5-*`/`2.6-*`; the `.d.ts` says `gpt-image-1` was shut down on 2026-10-23. The model stays configuration.

## Errors

```ts
if (e instanceof OpenAI.APIError) {
	e.status; // number | undefined (undefined for connection errors/timeouts)
	e.code; // e.g. 'moderation_blocked', 'rate_limit_exceeded'
	e.type;
	e.message;
	e.requestID;
}
```

Subclasses: `OpenAI.BadRequestError` (400), `RateLimitError` (429), `InternalServerError` (5xx), `APIConnectionError`, `APIConnectionTimeoutError`. An image prompt rejected by moderation is a 400 with `code: 'moderation_blocked'` (code name appears in the SDK types; the exact 400 shape was not reproduced). That is the case the name-free Retry exists for; store `code` as the failure reason.

## Cloudflare Images: upload (v1)

`POST https://api.cloudflare.com/client/v4/accounts/{account_id}/images/v1`, `multipart/form-data`, `Authorization: Bearer <CLOUDFLARE_API_TOKEN>` (permission: Images Write). Node 24 has global `fetch`, `FormData`, `Blob`: drop `axios`, `form-data`, `nanoid`.

```ts
const form = new FormData();
form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), `${id}.png`);
form.append('id', id); // optional custom ID
form.append('metadata', JSON.stringify(metadata)); // JSON string, as the old bot does
const res = await fetch(url, {
	method: 'POST',
	headers: { Authorization: `Bearer ${token}` }, // do NOT set Content-Type; fetch adds the boundary
	body: form,
	signal: AbortSignal.timeout(30_000),
});
const body = (await res.json()) as {
	success: boolean;
	errors: { code: number; message: string }[];
	result: {
		id: string;
		filename: string;
		uploaded: string;
		meta?: Record<string, unknown>;
		requireSignedURLs: boolean;
		variants: string[];
	} | null;
};
```

- `new Blob([png])` with the `Buffer` directly also typechecks (TS 7.0.2, `@types/node` 24); the `Uint8Array` wrap is optional.
- Limits: 10 MB per image; metadata at most 1024 bytes; custom `id` up to 1024 chars, may contain `/`; a custom ID cannot be combined with `requireSignedURLs: true` (error 5410).
- Failures: non-2xx with `success: false`, `errors[]`, `result: null`. Check both `res.ok` and `body.success`.
- Uploading an ID that already exists: believed to be HTTP 409 with error code 5409, **not documented on the pages read and not tested**. It matters for "upload retried in place": if a retry follows a timeout whose first request actually landed, treat a duplicate-ID error as success, or use a fresh ID per upload try.
- The old bot used `nanoid(10)` as the ID and built the public link as `${CLOUDFLARE_IMAGES_URL}/${id}.png`. Standard delivery URLs are `https://imagedelivery.net/<account_hash>/<id>/<variant>` and are returned in `result.variants`.
- Spec: metadata is `{ generationId }` only.

## Cloudflare Images: list (v2), for the import

`GET https://api.cloudflare.com/client/v4/accounts/{account_id}/images/v2` (permission: Images Read or Images Write).

| Query param                | Notes                                                                 |
| -------------------------- | --------------------------------------------------------------------- |
| `per_page`                 | default 1000, min 10, max 10000                                       |
| `continuation_token`       | from the previous page                                                |
| `sort_order`               | `asc` \| `desc` (default `desc`), by upload time                      |
| `meta.<field>[<operator>]` | optional server-side metadata filter (`eq`, `in`, ...; max 5 filters) |

```ts
type CfImage = {
	id: string;
	filename: string;
	uploaded: string; // ISO 8601, e.g. 2014-01-02T02:20:00.123Z
	meta?: Record<string, unknown>;
	requireSignedURLs: boolean;
	variants: string[];
	creator: string | null;
};
type ListBody = {
	success: boolean;
	errors: { code: number; message: string }[];
	result: { images: CfImage[]; continuation_token?: string | null } | null;
};

let token: string | undefined;
do {
	const u = new URL(`https://api.cloudflare.com/client/v4/accounts/${accountId}/images/v2`);
	u.searchParams.set('per_page', '1000');
	if (token) u.searchParams.set('continuation_token', token);
	const body = (await (await fetch(u, { headers: { Authorization: `Bearer ${apiToken}` } })).json()) as ListBody;
	if (!body.success || !body.result) throw new Error(JSON.stringify(body.errors));
	yield * body.result.images;
	token = body.result.continuation_token ?? undefined;
} while (token);
```

- The metadata field is called **`meta`** when read, but **`metadata`** in the upload form.
- Stop when `continuation_token` is absent/null/empty. The schema on the docs page lists only `images`; the token appears in the example response.
- `meta` may be missing on images uploaded without metadata; treat it as unknown input and validate with zod.
- Old metadata keys written by the bot (see `964580a:src/index.ts`): `source` (`twitch` | `discord`), `channel` (broadcaster **login**), `target` (name as typed, not normalised), `trigger` (`subscribing` | `gifting` | `custom` | `test`), `theme` (string, `''` when none), `style` (keyword or null). Early images may lack some keys.
- Filtering client-side is simplest and keeps the filter a pure, directly testable function (spec); the server-side `meta.` filter was not tried.
