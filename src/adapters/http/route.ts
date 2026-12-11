import type { Core } from '../../core/core.ts';

export interface Reply {
	status: number;
	/** Sent as JSON, unless `contentType` is given: then it is text sent as it is. */
	body: unknown;
	contentType?: string;
}

export interface RouteRequest {
	/** Values of the `:name` segments of the route's path, decoded. */
	params: Record<string, string>;
	query: URLSearchParams;
}

/** Answers GET; the server refuses every other method. */
export interface Route {
	/** `/fixed/:param/fixed`. */
	path: string;
	handler(core: Core, request: RouteRequest): Promise<Reply>;
}

export const notFound: Reply = { status: 404, body: { error: 'not_found' } };

export const badRequest = (message: string): Reply => ({ status: 400, body: { error: 'bad_request', message } });

/** The params when `pathname` fits `pattern`. */
function match(pattern: string, pathname: string): Record<string, string> | undefined {
	const expected = pattern.split('/');
	const actual = pathname.split('/');
	if (expected.length !== actual.length) return undefined;
	const params: Record<string, string> = {};
	for (const [i, segment] of expected.entries()) {
		if (!segment.startsWith(':')) {
			if (segment !== actual[i]) return undefined;
			continue;
		}
		try {
			params[segment.slice(1)] = decodeURIComponent(actual[i]!);
		} catch {
			return undefined;
		}
		if (params[segment.slice(1)] === '') return undefined;
	}
	return params;
}

export function findRoute(
	routes: Route[],
	pathname: string,
): { route: Route; params: Record<string, string> } | undefined {
	for (const route of routes) {
		const params = match(route.path, pathname);
		if (params) return { route, params };
	}
	return undefined;
}
