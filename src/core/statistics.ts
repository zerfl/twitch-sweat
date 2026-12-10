import { sql, type RawBuilder } from 'kysely';
import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';

/** Null `from`: no lower bound. Null `to`: now. */
export interface PeriodRequest {
	from: Date | null;
	to: Date | null;
}

export interface SummaryRequest extends PeriodRequest {
	/** Length of the top Recipients and top Gifters lists. */
	top: number;
}

interface Period {
	from: Date | null;
	to: Date;
}

interface ConnectionCounts {
	connected: number;
	disconnected: number;
}

export interface Uptime {
	/** From `from`, or from the first process start when there is none, to `to`. */
	periodSeconds: number;
	upSeconds: number;
	/** `upSeconds / periodSeconds`; 0 for an empty period. */
	ratio: number;
	processStarts: number;
	connections: { twitch: ConnectionCounts; discord: ConnectionCounts };
}

interface OutcomeCounts {
	succeeded: number;
	failed: number;
	pending: number;
}

/** Milliseconds. Percentiles interpolate; all null when nothing was measured. */
export interface Timing {
	count: number;
	avg: number | null;
	p50: number | null;
	p95: number | null;
}

interface ModelTokens {
	model: string;
	inputTokens: number;
	outputTokens: number;
}

interface Person {
	id: string;
	login: string;
	displayName: string;
}

/** Generations and everything hanging off them are counted in the period their Generation was created in. */
export interface Summary {
	period: { from: string | null; to: string };
	uptime: Uptime;
	generations: {
		total: number;
		byOutcome: OutcomeCounts;
		byTriggerKind: ({ triggerKind: string } & OutcomeCounts)[];
	};
	/** Triggers that made no Generation. */
	skippedTriggers: { reason: string; count: number }[];
	attempts: {
		total: number;
		/** Attempts after the first of their Generation. */
		retries: number;
		failed: number;
		/** Share of the Generations that ran at all which needed a Retry. */
		retryRate: number;
		failuresByStage: { text: number; image: number; upload: number };
	};
	/** Stages over every Attempt that got that far; `generationMs` over finished Generations, Retries included. */
	speed: { textMs: Timing; imageMs: Timing; uploadMs: Timing; generationMs: Timing };
	tokens: { text: ModelTokens[]; image: ModelTokens[] };
	styles: { style: string; count: number }[];
	/** By Sweatlings received. */
	topRecipients: { user: Person; sweatlings: number }[];
	/** By subs gifted: the size of each mass gift plus single gifts, whether or not the recipient got a Sweatling. */
	topGifters: { user: Person; gifts: number }[];
	/** Subs gifted by Gifters Twitch does not name, counted the same way. */
	anonymousGifts: number;
	announcements: { destination: string; sent: number; muted: number; failed: number }[];
	commands: { command: string; permitted: number; denied: number }[];
}

/** Aggregates over what the bot recorded, for dashboards. Everything is computed in SQL on request. */
export interface PersonStatistics {
	period: Summary['period'];
	user: Person;
	/** Generations with this person as Recipient. */
	received: Summary['generations'];
	firstSweatlingAt: string | null;
	lastSweatlingAt: string | null;
	styles: Summary['styles'];
	/** Subs they gifted, counted as for `topGifters`. */
	giftsGiven: number;
	/** Triggers that would have made them a Sweatling. */
	skippedTriggers: Summary['skippedTriggers'];
	commands: Summary['commands'];
}

export interface Statistics {
	summary(request: SummaryRequest): Promise<Summary>;
	/** By Twitch user ID or current login. Null for someone the bot has never seen. */
	forPerson(idOrLogin: string, period: PeriodRequest): Promise<PersonStatistics | null>;
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

interface TimingRow {
	count: number;
	avg: number | null;
	p50: number | null;
	p95: number | null;
}

const timing = (row: TimingRow | undefined): Timing => ({
	count: row?.count ?? 0,
	avg: row?.avg == null ? null : round(row.avg, 1),
	p50: row?.p50 == null ? null : round(row.p50, 1),
	p95: row?.p95 == null ? null : round(row.p95, 1),
});

const timingColumns = (value: RawBuilder<unknown>, name: string) => sql`
	count(${value})::int as ${sql.ref(`${name}_count`)},
	avg(${value})::float8 as ${sql.ref(`${name}_avg`)},
	(percentile_cont(0.5) within group (order by ${value}))::float8 as ${sql.ref(`${name}_p50`)},
	(percentile_cont(0.95) within group (order by ${value}))::float8 as ${sql.ref(`${name}_p95`)}`;

const person = (row: { twitch_user_id: string; login: string; display_name: string }): Person => ({
	id: row.twitch_user_id,
	login: row.login,
	displayName: row.display_name,
});

export function createStatistics(db: Db, clock: Clock): Statistics {
	// A run counts as up until its clean stop or, after a crash, its last heartbeat.
	async function uptime({ from, to }: Period): Promise<Uptime> {
		const first = await db
			.selectFrom('process_runs')
			.select((eb) => eb.fn.min('started_at').as('started_at'))
			.executeTakeFirst();
		const firstStart = first?.started_at ?? to;
		const since = from ?? (firstStart < to ? firstStart : to);
		const { rows } = await sql<{ up_seconds: number; process_starts: number }>`
			select
				coalesce(sum(extract(epoch from
					least(coalesce(stopped_at, last_heartbeat_at), ${to}) - greatest(started_at, ${since})
				)), 0)::float8 as up_seconds,
				(count(*) filter (where started_at >= ${since}))::int as process_starts
			from process_runs
			where started_at < ${to} and coalesce(stopped_at, last_heartbeat_at) > ${since}
		`.execute(db);
		const changes = await db
			.selectFrom('connection_events')
			.select(['service', 'event', (eb) => eb.fn.countAll<number>().as('count')])
			.where('created_at', '>=', since)
			.where('created_at', '<', to)
			.groupBy(['service', 'event'])
			.execute();
		const connections: Uptime['connections'] = {
			twitch: { connected: 0, disconnected: 0 },
			discord: { connected: 0, disconnected: 0 },
		};
		for (const { service, event, count } of changes) connections[service][event] = Number(count);

		const periodSeconds = Math.max(0, (to.getTime() - since.getTime()) / 1000);
		const upSeconds = round(rows[0]?.up_seconds ?? 0, 3);
		return {
			periodSeconds,
			upSeconds,
			ratio: periodSeconds > 0 ? round(upSeconds / periodSeconds, 4) : 0,
			processStarts: rows[0]?.process_starts ?? 0,
			connections,
		};
	}

	async function generations(within: Within, only = everything): Promise<Summary['generations']> {
		const { rows } = await sql<{ trigger_kind: string } & OutcomeCounts>`
			select trigger_kind,
				(count(*) filter (where status = 'succeeded'))::int as succeeded,
				(count(*) filter (where status = 'failed'))::int as failed,
				(count(*) filter (where status = 'pending'))::int as pending
			from generations g where g.status <> 'skipped' and ${only} and ${within('g.created_at')}
			group by trigger_kind order by trigger_kind
		`.execute(db);
		const byOutcome = { succeeded: 0, failed: 0, pending: 0 };
		for (const row of rows) {
			byOutcome.succeeded += row.succeeded;
			byOutcome.failed += row.failed;
			byOutcome.pending += row.pending;
		}
		return {
			total: byOutcome.succeeded + byOutcome.failed + byOutcome.pending,
			byOutcome,
			byTriggerKind: rows.map(({ trigger_kind, ...counts }) => ({ triggerKind: trigger_kind, ...counts })),
		};
	}

	async function attempts(within: Within): Promise<Pick<Summary, 'attempts' | 'speed'>> {
		const { rows } = await sql<Record<string, number | null>>`
			select
				count(*)::int as total,
				(count(*) filter (where a.number > 1))::int as retries,
				(count(*) filter (where a.outcome = 'failed'))::int as failed,
				count(distinct a.generation_id)::int as generations,
				(count(distinct a.generation_id) filter (where a.number > 1))::int as retried,
				(count(*) filter (where a.failure_stage = 'text'))::int as failed_text,
				(count(*) filter (where a.failure_stage = 'image'))::int as failed_image,
				(count(*) filter (where a.failure_stage = 'upload'))::int as failed_upload,
				${timingColumns(sql.ref('a.text_ms'), 'text')},
				${timingColumns(sql.ref('a.image_ms'), 'image')},
				${timingColumns(sql.ref('a.upload_ms'), 'upload')}
			from attempts a join generations g on g.id = a.generation_id
			where ${within('g.created_at')}
		`.execute(db);
		const whole = await sql<Record<string, number | null>>`
			select ${timingColumns(sql`extract(epoch from g.completed_at - g.created_at) * 1000`, 'generation')}
			from generations g
			where g.completed_at is not null and g.status in ('succeeded', 'failed') and g.source <> 'import'
				and ${within('g.created_at')}
		`.execute(db);
		const row = { ...rows[0], ...whole.rows[0] };
		const count = (name: string) => row[name] ?? 0;
		const stage = (name: string): Timing =>
			timing({
				count: count(`${name}_count`),
				avg: row[`${name}_avg`] ?? null,
				p50: row[`${name}_p50`] ?? null,
				p95: row[`${name}_p95`] ?? null,
			});
		return {
			attempts: {
				total: count('total'),
				retries: count('retries'),
				failed: count('failed'),
				retryRate: count('generations') > 0 ? round(count('retried') / count('generations'), 4) : 0,
				failuresByStage: {
					text: count('failed_text'),
					image: count('failed_image'),
					upload: count('failed_upload'),
				},
			},
			speed: {
				textMs: stage('text'),
				imageMs: stage('image'),
				uploadMs: stage('upload'),
				generationMs: stage('generation'),
			},
		};
	}

	async function tokens(within: Within, kind: 'text' | 'image'): Promise<ModelTokens[]> {
		const model = sql.ref(`a.${kind}_model`);
		const { rows } = await sql<{ model: string; input_tokens: number; output_tokens: number }>`
			select ${model} as model,
				coalesce(sum(${sql.ref(`a.${kind}_input_tokens`)}), 0)::float8 as input_tokens,
				coalesce(sum(${sql.ref(`a.${kind}_output_tokens`)}), 0)::float8 as output_tokens
			from attempts a join generations g on g.id = a.generation_id
			where ${model} is not null and ${within('g.created_at')}
			group by ${model} order by ${model}
		`.execute(db);
		return rows.map((row) => ({
			model: row.model,
			inputTokens: row.input_tokens,
			outputTokens: row.output_tokens,
		}));
	}

	async function styles(within: Within, only = everything): Promise<Summary['styles']> {
		const { rows } = await sql<{ style: string; count: number }>`
			select style, count(*)::int as count
			from generations g where style is not null and ${only} and ${within('g.created_at')}
			group by style order by count desc, style
		`.execute(db);
		return rows;
	}

	/** People ranked by the Generations matching `condition` that name them in `column`. */
	async function ranking(within: Within, column: string, condition: RawBuilder<unknown>, top: number) {
		const { rows } = await sql<{ twitch_user_id: string; login: string; display_name: string; count: number }>`
			select u.twitch_user_id, u.login, u.display_name, count(*)::int as count
			from generations g join users u on u.twitch_user_id = ${sql.ref(column)}
			where ${condition} and ${within('g.created_at')}
			group by u.twitch_user_id
			order by count desc, u.login
			limit ${top}
		`.execute(db);
		return rows.map((row) => ({ user: person(row), count: row.count }));
	}

	/**
	 * One row per gift with its Gifter (null: anonymous) and how many subs it gave. A mass gift counts its size; its
	 * single `sub_gift`s count only when the mass gift's own Trigger left no Generation to take the size from.
	 */
	const giftedSubs = (within: Within) => sql`
		with mass as (
			select g.gifter_user_id, g.community_gift_id, g.gift_total
			from generations g
			where g.trigger_kind = 'community_sub_gift' and g.gift_total is not null and ${within('g.created_at')}
		), single as (
			select g.gifter_user_id, g.community_gift_id from generations g
			where g.trigger_kind = 'sub_gift' and g.status <> 'skipped' and ${within('g.created_at')}
			union all
			select s.gifter_user_id, s.community_gift_id from skipped_triggers s
			where s.trigger_kind = 'sub_gift' and ${within('s.created_at')}
		)
		select gifter_user_id, gift_total as subs from mass
		union all
		select gifter_user_id, 1 as subs from single
		where not exists (select from mass where mass.community_gift_id = single.community_gift_id)
	`;

	async function topGifters(within: Within, top: number): Promise<Summary['topGifters']> {
		const { rows } = await sql<{ twitch_user_id: string; login: string; display_name: string; gifts: number }>`
			select u.twitch_user_id, u.login, u.display_name, sum(gifted.subs)::int as gifts
			from (${giftedSubs(within)}) gifted join users u on u.twitch_user_id = gifted.gifter_user_id
			group by u.twitch_user_id
			order by gifts desc, u.login
			limit ${top}
		`.execute(db);
		return rows.map((row) => ({ user: person(row), gifts: row.gifts }));
	}

	/** Subs gifted by one Gifter; by anonymous ones when `gifterId` is null. */
	async function giftsBy(within: Within, gifterId: string | null): Promise<number> {
		const { rows } = await sql<{ gifts: number }>`
			select coalesce(sum(gifted.subs), 0)::int as gifts
			from (${giftedSubs(within)}) gifted
			where gifted.gifter_user_id is not distinct from ${gifterId}
		`.execute(db);
		return rows[0]?.gifts ?? 0;
	}

	async function skippedTriggers(within: Within, only = everything): Promise<Summary['skippedTriggers']> {
		const { rows } = await sql<{ reason: string; count: number }>`
			select reason, count(*)::int as count
			from skipped_triggers s where ${only} and ${within('s.created_at')}
			group by reason order by count desc, reason
		`.execute(db);
		return rows;
	}

	async function announcements(within: Within): Promise<Summary['announcements']> {
		const { rows } = await sql<Summary['announcements'][number]>`
			select destination,
				(count(*) filter (where status = 'sent'))::int as sent,
				(count(*) filter (where status = 'muted'))::int as muted,
				(count(*) filter (where status = 'failed'))::int as failed
			from announcements n where ${within('n.created_at')}
			group by destination order by destination
		`.execute(db);
		return rows;
	}

	async function commands(within: Within, only = everything): Promise<Summary['commands']> {
		const { rows } = await sql<Summary['commands'][number]>`
			select command,
				(count(*) filter (where permitted))::int as permitted,
				(count(*) filter (where not permitted))::int as denied
			from command_invocations c where ${only} and ${within('c.created_at')}
			group by command order by count(*) desc, command
		`.execute(db);
		return rows;
	}

	return {
		async forPerson(idOrLogin, request) {
			const found = await db
				.selectFrom('users')
				.select(['twitch_user_id', 'login', 'display_name'])
				.where((eb) =>
					eb.or([eb('twitch_user_id', '=', idOrLogin), eb(eb.fn('lower', ['login']), '=', idOrLogin.toLowerCase())]),
				)
				// Same precedence as the Sweatling lists: an ID first, then the latest holder of a login.
				.orderBy(sql`twitch_user_id = ${idOrLogin}`, 'desc')
				.orderBy('last_seen_at', 'desc')
				.executeTakeFirst();
			if (!found) return null;
			const id = found.twitch_user_id;
			const period: Period = { from: request.from, to: request.to ?? clock.now() };
			const within = periodFilter(period);
			const asRecipient = sql`g.recipient_user_id = ${id}`;
			const [received, span, giftsGiven] = await Promise.all([
				generations(within, asRecipient),
				sql<{ first: Date | null; last: Date | null }>`
					select min(coalesce(g.completed_at, g.created_at)) as first,
						max(coalesce(g.completed_at, g.created_at)) as last
					from generations g
					where g.status = 'succeeded' and ${asRecipient} and ${within('g.created_at')}
				`.execute(db),
				giftsBy(within, id),
			]);
			return {
				period: { from: period.from?.toISOString() ?? null, to: period.to.toISOString() },
				user: person(found),
				received,
				firstSweatlingAt: span.rows[0]?.first?.toISOString() ?? null,
				lastSweatlingAt: span.rows[0]?.last?.toISOString() ?? null,
				styles: await styles(within, asRecipient),
				giftsGiven,
				skippedTriggers: await skippedTriggers(within, sql`s.recipient_user_id = ${id}`),
				commands: await commands(within, sql`c.caller_user_id = ${id}`),
			};
		},
		async summary({ top, ...request }) {
			const period: Period = { from: request.from, to: request.to ?? clock.now() };
			const within = periodFilter(period);
			const [up, made, ran, textTokens, imageTokens, recipients, gifters, anonymousGifts] = await Promise.all([
				uptime(period),
				generations(within),
				attempts(within),
				tokens(within, 'text'),
				tokens(within, 'image'),
				ranking(within, 'g.recipient_user_id', sql`g.status = 'succeeded'`, top),
				topGifters(within, top),
				giftsBy(within, null),
			]);
			return {
				period: { from: period.from?.toISOString() ?? null, to: period.to.toISOString() },
				uptime: up,
				generations: made,
				skippedTriggers: await skippedTriggers(within),
				attempts: ran.attempts,
				speed: ran.speed,
				tokens: { text: textTokens, image: imageTokens },
				styles: await styles(within),
				topRecipients: recipients.map(({ user, count }) => ({ user, sweatlings: count })),
				topGifters: gifters,
				anonymousGifts,
				announcements: await announcements(within),
				commands: await commands(within),
			};
		},
	};
}

const everything: RawBuilder<unknown> = sql`true`;

/** SQL condition: the timestamp column lies in the period (`from` inclusive, `to` exclusive). */
type Within = (column: string) => RawBuilder<unknown>;

const periodFilter =
	({ from, to }: Period): Within =>
	(column) =>
		from ? sql`${sql.ref(column)} >= ${from} and ${sql.ref(column)} < ${to}` : sql`${sql.ref(column)} < ${to}`;
