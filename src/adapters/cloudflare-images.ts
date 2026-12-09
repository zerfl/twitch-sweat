import { randomBytes } from 'node:crypto';
import type { ImageHost } from '../core/ports.ts';

export interface CloudflareImagesOptions {
	accountId: string;
	apiToken: string;
	/** `CLOUDFLARE_IMAGES_URL`: where the images are served from. */
	publicUrl: string;
}

interface UploadBody {
	success: boolean;
	errors: { code: number; message: string }[];
	result: { id: string } | null;
}

export function createCloudflareImages({ accountId, apiToken, publicUrl }: CloudflareImagesOptions): ImageHost {
	const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/images/v1`;
	const base = publicUrl.replace(/\/+$/, '');

	return {
		async upload(image, metadata) {
			// A fresh ID per call: a retry after a timeout cannot collide with an upload that did land.
			const imageId = randomBytes(8).toString('base64url');
			const form = new FormData();
			form.append('file', new Blob([new Uint8Array(image)], { type: 'image/png' }), `${imageId}.png`);
			form.append('id', imageId);
			form.append('metadata', JSON.stringify(metadata));
			const res = await fetch(endpoint, {
				method: 'POST',
				headers: { Authorization: `Bearer ${apiToken}` },
				body: form,
				signal: AbortSignal.timeout(30_000),
			});
			const body = (await res.json().catch(() => null)) as UploadBody | null;
			if (!res.ok || !body?.success || !body.result) {
				const reason = body?.errors?.map((e) => `${e.code} ${e.message}`).join('; ');
				throw new Error(`Cloudflare upload failed: ${res.status} ${reason || res.statusText}`);
			}
			return { imageId: body.result.id };
		},
		url: (imageId) => `${base}/${imageId}.png`,
	};
}
