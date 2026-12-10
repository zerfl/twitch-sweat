import OpenAI from 'openai';
import type { ImageModel, TextModel } from '../core/ports.ts';

export interface OpenAIOptions {
	apiKey: string;
	/** Cloudflare AI Gateway URL; OpenAI directly when absent. */
	baseURL?: string | undefined;
	textModel: string;
	imageModel: string;
}

// The only file that imports the OpenAI SDK.
export function createOpenAIAdapter({ apiKey, baseURL, textModel, imageModel }: OpenAIOptions): {
	textModel: TextModel;
	imageModel: ImageModel;
} {
	// No SDK retries: the core counts Attempts and rate-limits them.
	const client = new OpenAI({ apiKey, baseURL, maxRetries: 0, timeout: 180_000 });

	return {
		textModel: {
			async complete({ instructions, input }) {
				// `store` and `metadata` as the old bot sent them, so responses stay findable in the OpenAI dashboard.
				const res = await client.responses
					.create({
						model: textModel,
						instructions,
						input,
						store: true,
						metadata: { source: 'twitch', product: 'ai-images' },
					})
					.catch(rethrow);
				if (res.error) throw new Error(`${res.error.code}: ${res.error.message}`);
				if (res.status === 'incomplete') throw new Error(`incomplete: ${res.incomplete_details?.reason}`);
				const text = res.output_text.trim();
				// A refusal leaves the text empty.
				if (!text) throw new Error('no text returned');
				return {
					text,
					model: res.model,
					usage: res.usage ? { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens } : null,
				};
			},
		},
		imageModel: {
			async generate(prompt) {
				const res = await client.images
					.generate({ model: imageModel, prompt, size: '1024x1024', quality: 'medium', background: 'opaque', n: 1 })
					.catch(rethrow);
				const b64 = res.data?.[0]?.b64_json;
				if (!b64) throw new Error('no image returned');
				return {
					image: Buffer.from(b64, 'base64'),
					// The response does not name the model.
					model: imageModel,
					usage: res.usage ? { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens } : null,
				};
			},
		},
	};
}

// Puts the error code first: it becomes the Attempt's failure reason (e.g. `moderation_blocked`).
function rethrow(err: unknown): never {
	if (err instanceof OpenAI.APIError && err.code) throw new Error(`${err.code}: ${err.message}`, { cause: err });
	throw err;
}
