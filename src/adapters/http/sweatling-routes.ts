import type { PageRequest } from '../../core/sweatling-reader.ts';
import { badRequest, notFound, type Reply, type Route } from './route.ts';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// Short enough to stay an exact JS number and inside a Postgres bigint.
const isId = (text: string) => /^\d{1,15}$/.test(text);

/** `?limit=` and `?before=`, or the reply saying what is wrong with them. */
function pageRequest(query: URLSearchParams): PageRequest | Reply {
	const limit = query.get('limit');
	const before = query.get('before');
	if (limit !== null && !(isId(limit) && Number(limit) >= 1 && Number(limit) <= MAX_LIMIT)) {
		return badRequest(`limit must be a number from 1 to ${MAX_LIMIT}`);
	}
	// Imported Sweatlings have cursors of 0 and below.
	if (before !== null && !/^-?\d{1,15}$/.test(before))
		return badRequest('before must be the nextCursor of an earlier page');
	return {
		limit: limit === null ? DEFAULT_LIMIT : Number(limit),
		before: before === null ? null : Number(before),
	};
}

export const sweatlingRoutes: Route[] = [
	{
		path: '/sweatlings',
		handler: async (core, { query }) => {
			const page = pageRequest(query);
			if ('status' in page) return page;
			return { status: 200, body: await core.sweatlings.recent(page) };
		},
	},
	{
		path: '/users/:idOrLogin/sweatlings',
		handler: async (core, { params, query }) => {
			const page = pageRequest(query);
			if ('status' in page) return page;
			return { status: 200, body: await core.sweatlings.forPerson(params.idOrLogin!, page) };
		},
	},
	{
		path: '/sweatlings/:id',
		handler: async (core, { params }) => {
			if (!isId(params.id!)) return badRequest('id must be a number');
			const sweatling = await core.sweatlings.byId(Number(params.id));
			return sweatling ? { status: 200, body: sweatling } : notFound;
		},
	},
];
