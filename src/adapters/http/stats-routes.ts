import type { PeriodRequest } from '../../core/statistics.ts';
import { badRequest, notFound, type Reply, type Route } from './route.ts';

const DEFAULT_TOP = 10;
const MAX_TOP = 100;

/** A date (`2026-01-31`) or date-time (`2026-01-31T12:00:00Z`); undefined when it is neither. */
function instant(text: string): Date | undefined {
	if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(text)) return undefined;
	const date = new Date(text);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

/** `?from=` and `?to=`, or the reply saying what is wrong with them. */
function periodRequest(query: URLSearchParams): PeriodRequest | Reply {
	const period: PeriodRequest = { from: null, to: null };
	for (const key of ['from', 'to'] as const) {
		const text = query.get(key);
		if (text === null) continue;
		const date = instant(text);
		if (!date) return badRequest(`${key} must be an ISO 8601 date or date-time`);
		period[key] = date;
	}
	if (period.from && period.to && period.from > period.to) return badRequest('from must not be after to');
	return period;
}

export const statsRoutes: Route[] = [
	{
		path: '/stats',
		handler: async (core, { query }) => {
			const period = periodRequest(query);
			if ('status' in period) return period;
			const top = query.get('top') ?? String(DEFAULT_TOP);
			if (!/^\d{1,3}$/.test(top) || Number(top) < 1 || Number(top) > MAX_TOP) {
				return badRequest(`top must be a number from 1 to ${MAX_TOP}`);
			}
			return { status: 200, body: await core.statistics.summary({ ...period, top: Number(top) }) };
		},
	},
	{
		path: '/users/:idOrLogin/stats',
		handler: async (core, { params, query }) => {
			const period = periodRequest(query);
			if ('status' in period) return period;
			const stats = await core.statistics.forPerson(params.idOrLogin!, period);
			return stats ? { status: 200, body: stats } : notFound;
		},
	},
];
