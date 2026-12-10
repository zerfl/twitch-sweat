import type { ImageListing } from '../core/import/ports.ts';

interface ListBody {
	success: boolean;
	errors: { code: number; message: string }[];
	result: { images: { id: string; uploaded: string; meta?: unknown }[]; continuation_token?: string | null } | null;
}

/** Every image of the Cloudflare Images account, read page by page. */
export function createCloudflareImageListing({
	accountId,
	apiToken,
}: {
	accountId: string;
	apiToken: string;
}): ImageListing {
	return {
		async *list() {
			let token: string | undefined;
			do {
				const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${accountId}/images/v2`);
				url.searchParams.set('per_page', '1000');
				if (token) url.searchParams.set('continuation_token', token);
				const res = await fetch(url, {
					headers: { Authorization: `Bearer ${apiToken}` },
					signal: AbortSignal.timeout(60_000),
				});
				const body = (await res.json().catch(() => null)) as ListBody | null;
				if (!res.ok || !body?.success || !body.result) {
					const reason = body?.errors?.map((e) => `${e.code} ${e.message}`).join('; ');
					throw new Error(`Cloudflare image listing failed: ${res.status} ${reason || res.statusText}`);
				}
				for (const image of body.result.images) {
					yield { id: image.id, uploaded: new Date(image.uploaded), meta: image.meta };
				}
				token = body.result.continuation_token || undefined;
			} while (token);
		},
	};
}
