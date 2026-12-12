import { bareName } from '../names.ts';
import { sql, type Insertable, type Selectable } from 'kysely';
import type { Logger } from 'pino';
import type { Db } from '../../db/database.ts';
import type { AttemptsTable, GenerationsTable } from '../../db/schema.ts';
import type { People } from '../people.ts';
import type { PersonList } from '../person-list.ts';
import type { Ports } from '../ports.ts';
import type { SkippedTriggers } from '../skipped-triggers.ts';
import type { TwitchUser } from '../twitch.ts';
import type { Interpretation } from './interpretation.ts';
import { buildPrompt } from './prompt.ts';
import { createRateLimiter } from './rate-limiter.ts';
import type { Style, Styles } from '../styles.ts';
import { ANONYMOUS, type SubscriptionTrigger } from './subscription.ts';

/** A Bot Admin or the Operator asks for a Sweatling for a name they typed. */
export interface ManualTrigger {
	kind: 'manual';
	source: 'twitch' | 'discord';
	/** As typed. Need not be a Twitch account; a leading `@` is dropped. */
	name: string;
	/** Style keyword as typed. Anything not in the catalogue means a random Style. */
	style: string | null;
	/** Null when the Operator asked over Discord. */
	requester: TwitchUser | null;
}

/** What asks for a Sweatling. */
export type Trigger = ManualTrigger | SubscriptionTrigger;

/**
 * What `submit` made of a Trigger. Triggers that are skipped get their own status here.
 * `duplicate`: Twitch delivered the notice before; nothing new was recorded.
 * `skipped`: no Generation was made, and why; whoever asked should be told.
 */
export type Submission =
	{ status: 'accepted'; generationId: number } | { status: 'duplicate' } | { status: 'skipped'; reason: 'opted_out' };

/** `submit` rejects with this when Twitch could not be asked whose name it is. Nothing was recorded; the caller owes the requester a reply. */
export class RecipientLookupError extends Error {
	name = 'RecipientLookupError';
	subjectName: string;
	constructor(subjectName: string, cause: unknown) {
		super(`Twitch user lookup failed for ${subjectName}`, { cause });
		this.subjectName = subjectName;
	}
}

/** A Generation that has ended, as told to subscribers. */
export interface FinishedGeneration {
	id: number;
	trigger: Trigger;
	subjectName: string;
	/** Null when the Subject Name is not a Twitch account. */
	recipient: TwitchUser | null;
	/** Style keyword. */
	style: string;
	theme: string | null;
	result:
		| { status: 'succeeded'; imageId: string; imageUrl: string; /** Order of success. */ deliverySeq: number }
		| { status: 'failed' }
		/** No longer wanted when an Attempt was due. Nothing is announced; whoever asked for a Manual Generation is told. */
		| { status: 'skipped'; reason: Unwanted };
}

/** Why a Generation is not wanted (any more). */
export type Unwanted = 'opted_out' | 'banned_gifter';

export type GenerationListener = (generation: FinishedGeneration) => Promise<void> | void;

export interface GenerationService {
	/** Records the Generation as pending and queues it. Resolves once it is recorded, not when it is finished. */
	submit(trigger: Trigger): Promise<Submission>;
	/** True when the notice with this Twitch `message_id` already has a Generation, whatever became of it. */
	knows(messageId: string): Promise<boolean>;
	/** Calls `listener` with every Generation that ends: succeeded, failed or skipped. Returns the unsubscribe function. */
	subscribe(listener: GenerationListener): () => void;
	/** Resolves once no Generation is running and listeners have been told. One waiting for the rate limit is not running. */
	idle(): Promise<void>;
	/**
	 * For shutdown: starts no further Attempt, then waits up to `graceMs` for the running ones and their listeners.
	 * Whatever did not run stays pending in the database, as does every Trigger submitted from now on.
	 */
	stop(graceMs: number): Promise<void>;
	/**
	 * For startup: queues the Generations a previous run left pending, continuing from the Attempts they already made.
	 * Returns the ones it ended instead (too old, no Attempts left, no longer wanted). Subscribers are not told about
	 * those: nothing can be announced this early.
	 */
	resume(): Promise<FinishedGeneration[]>;
	/** Generations that succeeded or failed from `since` up to `until`, oldest first. */
	finishedBetween(since: Date, until: Date): Promise<FinishedGeneration[]>;
}

export interface GenerationDeps {
	db: Db;
	ports: Ports;
	people: People;
	logger: Logger;
	/** Attempts started per minute, across all Generations. */
	imagesPerMinute: number;
	/** `MAX_RETRIES`: the most Attempts one Generation makes, the first included. */
	maxAttempts: number;
	interpretation: Interpretation;
	styles: Styles;
	optOuts: PersonList;
	bannedGifters: PersonList;
	skippedTriggers: SkippedTriggers;
}

/** A Generation as the service holds it while it runs. */
interface Generation {
	id: number;
	trigger: Trigger;
	subjectName: string;
	recipient: TwitchUser | null;
	style: Style;
	meaning: string | null;
	theme: string | null;
	createdAt: Date;
}

/** What a Trigger decides about its Generation before it is recorded. */
interface Subject {
	subjectName: string;
	recipient: TwitchUser | null;
	style: Style;
	/** Columns only this kind of Trigger fills. */
	columns: Partial<Insertable<GenerationsTable>>;
}

type Stage = 'text' | 'image' | 'upload';
type AttemptRecord = Omit<AttemptsTable, 'id'>;

// Serialises delivery sequence assignment across connections.
const DELIVERY_SEQ_LOCK = 7_364_001;

const UPLOAD_TRIES = 3;
const DATABASE_TRIES = 3;

/** A pending Generation older than this at startup is given up on. */
export const RESUME_WINDOW_MS = 10 * 60_000;

/** The Trigger a stored Generation came from, for resuming it. Undefined when the row does not hold enough to rebuild it. */
function restoreTrigger(
	row: Selectable<GenerationsTable>,
	users: { recipient: TwitchUser | null; requester: TwitchUser | null; gifter: TwitchUser | null },
): Trigger | undefined {
	if (row.source === 'import') return undefined;
	if (row.trigger_kind === 'manual') {
		return {
			kind: 'manual',
			source: row.source,
			name: row.subject_name,
			style: row.style,
			requester: users.requester,
		};
	}
	if (row.source !== 'twitch' || row.twitch_message_id === null) return undefined;
	return {
		kind: row.trigger_kind as SubscriptionTrigger['kind'],
		source: 'twitch',
		messageId: row.twitch_message_id,
		recipient: users.recipient,
		gifter: users.gifter,
		communityGiftId: row.community_gift_id,
		giftTotal: row.gift_total,
		subTier: row.sub_tier as SubscriptionTrigger['subTier'],
		months: row.months,
	};
}

export function createGenerationService({
	db,
	ports,
	people,
	logger,
	imagesPerMinute,
	maxAttempts,
	interpretation,
	styles,
	optOuts,
	bannedGifters,
	skippedTriggers,
}: GenerationDeps): GenerationService {
	const { clock } = ports;
	const logFor = ({ id, subjectName }: Pick<Generation, 'id' | 'subjectName'>) =>
		logger.child({ generationId: id, subjectName });
	const queue = createRateLimiter(clock, imagesPerMinute, 60_000);
	const listeners = new Set<GenerationListener>();

	/** Tries `work` up to `limit` times in a row. Rejects with the last error. */
	const inARow = async <T>(limit: number, what: string, log: Logger, work: () => Promise<T>): Promise<T> => {
		for (let tries = 1; ; tries++) {
			try {
				return await work();
			} catch (err) {
				if (tries >= limit) throw err;
				log.warn({ err, tries }, `${what} failed, trying again`);
			}
		}
	};

	/** Within one Attempt, so a host hiccup does not throw a good image away. */
	const upload = (image: Uint8Array, generationId: number, log: Logger) =>
		inARow(UPLOAD_TRIES, 'upload', log, () => ports.imageHost.upload(image, { generationId }));

	/** A write the Generation's record depends on. */
	const persist = <T>(what: string, generation: Pick<Generation, 'id' | 'subjectName'>, write: () => Promise<T>) =>
		inARow(DATABASE_TRIES, what, logFor(generation), write);

	/** One run of the pipeline: text model, image model, upload. Never rejects; the row says how it went. */
	const attempt = async (generation: Generation, number: number): Promise<{ imageId: string } | undefined> => {
		const retry = number > 1;
		const log = logFor(generation).child({ attempt: number });
		log.info({ retry }, 'attempt started');
		const startedAt = clock.now();
		const record: AttemptRecord = {
			generation_id: generation.id,
			number,
			prompt: null,
			text_model: null,
			image_model: null,
			text_ms: null,
			image_ms: null,
			upload_ms: null,
			text_input_tokens: null,
			text_output_tokens: null,
			image_input_tokens: null,
			image_output_tokens: null,
			outcome: 'failed',
			failure_stage: null,
			failure_reason: null,
			started_at: startedAt,
			finished_at: startedAt,
		};
		let stage: Stage = 'text';
		const timed = async <T>(next: Stage, work: () => Promise<T>): Promise<T> => {
			stage = next;
			const from = clock.now().getTime();
			try {
				return await work();
			} finally {
				record[`${next}_ms`] = clock.now().getTime() - from;
			}
		};

		let uploaded: { imageId: string } | undefined;
		try {
			const request = buildPrompt({
				subjectName: generation.subjectName,
				meaning: generation.meaning,
				theme: generation.theme,
				style: generation.style,
				retry,
			});
			const text = await timed('text', () => ports.textModel.complete(request));
			const prompt = text.text;
			record.prompt = prompt;
			record.text_model = text.model;
			record.text_input_tokens = text.usage?.inputTokens ?? null;
			record.text_output_tokens = text.usage?.outputTokens ?? null;
			log.info({ textMs: record.text_ms }, 'prompt written');
			log.debug({ prompt }, 'prompt');

			const image = await timed('image', () => ports.imageModel.generate(prompt));
			record.image_model = image.model;
			record.image_input_tokens = image.usage?.inputTokens ?? null;
			record.image_output_tokens = image.usage?.outputTokens ?? null;
			log.info({ imageMs: record.image_ms }, 'image created');

			uploaded = await timed('upload', () => upload(image.image, generation.id, log));
			record.outcome = 'succeeded';
			log.info(
				{ imageId: uploaded.imageId, imageUrl: ports.imageHost.url(uploaded.imageId), uploadMs: record.upload_ms },
				'image uploaded',
			);
		} catch (err) {
			record.failure_stage = stage;
			record.failure_reason = err instanceof Error ? err.message : String(err);
			log.warn({ err, stage }, 'attempt failed');
		}
		record.finished_at = clock.now();
		// The Attempt happened whether or not its row can be written.
		await persist('recording the attempt', generation, () => db.insertInto('attempts').values(record).execute()).catch(
			(err: unknown) => log.error({ err }, 'attempt not recorded'),
		);
		return uploaded;
	};

	const succeed = (generation: Generation, imageId: string) =>
		persist('recording the success', generation, () => recordSuccess(generation, imageId));

	const recordSuccess = (generation: Generation, imageId: string) =>
		db.transaction().execute(async (trx) => {
			// Without the lock a lower number could be committed after a higher one and be missed by a replay.
			await sql`select pg_advisory_xact_lock(${DELIVERY_SEQ_LOCK})`.execute(trx);
			const row = await trx
				.updateTable('generations')
				.set({
					status: 'succeeded',
					image_id: imageId,
					completed_at: clock.now(),
					delivery_seq: sql<number>`nextval('generation_delivery_seq')`,
				})
				.where('id', '=', generation.id)
				.returning('delivery_seq')
				.executeTakeFirstOrThrow();
			return row.delivery_seq!;
		});

	const end = (generation: Generation, status: 'failed' | 'skipped') =>
		persist(`recording the Generation as ${status}`, generation, () =>
			db
				.updateTable('generations')
				.set({ status, completed_at: clock.now() })
				.where('id', '=', generation.id)
				.execute(),
		);

	const finished = (generation: Generation, result: FinishedGeneration['result']): FinishedGeneration => ({
		id: generation.id,
		trigger: generation.trigger,
		subjectName: generation.subjectName,
		recipient: generation.recipient,
		style: generation.style.keyword,
		theme: generation.theme,
		result,
	});

	/** Listeners are told side by side: a slow or failing one does not hold up the others. */
	const tell = async (generation: Generation, result: FinishedGeneration['result']) => {
		const told = finished(generation, result);
		await Promise.all(
			[...listeners].map(async (listener) => {
				try {
					await listener(told);
				} catch (err) {
					logFor(generation).error({ err }, 'generation listener failed');
				}
			}),
		);
	};

	const knownUser = async (id: string | null): Promise<TwitchUser | null> => {
		if (id === null) return null;
		const user = await db.selectFrom('users').selectAll().where('twitch_user_id', '=', id).executeTakeFirst();
		return user ? { id: user.twitch_user_id, login: user.login, displayName: user.display_name } : null;
	};

	/** The one check of whether a Sweatling is (still) wanted: asked when a Manual Generation is submitted, before every Attempt and on resume. */
	const unwanted = async ({
		trigger,
		subjectName,
		recipient,
	}: Pick<Generation, 'trigger' | 'subjectName' | 'recipient'>): Promise<Unwanted | null> => {
		// A name-only row holds a login, which a display name need not match.
		if (await optOuts.has({ id: recipient?.id ?? null, login: recipient?.login ?? subjectName })) return 'opted_out';
		const gift = trigger.kind === 'sub_gift' || trigger.kind === 'community_sub_gift';
		if (gift && trigger.gifter && (await bannedGifters.has(trigger.gifter))) return 'banned_gifter';
		return null;
	};

	const recordSkip = (
		{ trigger, subjectName, recipient }: Pick<Generation, 'trigger' | 'subjectName' | 'recipient'>,
		reason: Unwanted,
	) =>
		skippedTriggers.record({
			trigger_kind: trigger.kind,
			source: trigger.source,
			twitch_message_id: trigger.kind === 'manual' ? null : trigger.messageId,
			subject_name: subjectName,
			recipient_user_id: recipient?.id ?? null,
			gifter_user_id: trigger.kind === 'manual' ? null : (trigger.gifter?.id ?? null),
			community_gift_id: trigger.kind === 'manual' ? null : trigger.communityGiftId,
			requester_user_id: trigger.kind === 'manual' ? (trigger.requester?.id ?? null) : null,
			reason,
		});

	/** Ends the Generation as skipped when it is no longer wanted, and says why. Subscribers are not told. */
	const skipIfUnwanted = async (generation: Generation): Promise<Unwanted | null> => {
		const reason = await unwanted(generation);
		if (!reason) return null;
		await end(generation, 'skipped');
		await recordSkip(generation, reason);
		logFor(generation).info({ reason }, 'generation skipped: no longer wanted');
		return reason;
	};

	/** A stored Generation as it was when submitted. Undefined when the row does not hold enough to rebuild its Trigger. */
	const rebuild = async (row: Selectable<GenerationsTable>): Promise<Generation | undefined> => {
		const [recipient, requester, gifter] = await Promise.all([
			knownUser(row.recipient_user_id),
			knownUser(row.requester_user_id),
			knownUser(row.gifter_user_id),
		]);
		const trigger = restoreTrigger(row, { recipient, requester, gifter });
		if (!trigger) return undefined;
		return {
			id: row.id,
			trigger,
			subjectName: row.subject_name,
			recipient,
			style: (await styles.ofGeneration(row)) ?? (await styles.pick()),
			meaning: row.meaning,
			theme: row.theme,
			createdAt: row.created_at,
		};
	};

	/** Makes Attempt `number`; when it fails and Attempts remain, the Retry goes back through the queue. */
	const run = async (generation: Generation, number: number) => {
		try {
			const reason = await skipIfUnwanted(generation);
			if (reason) {
				await tell(generation, { status: 'skipped', reason });
				return;
			}
			const uploaded = await attempt(generation, number);
			if (uploaded) {
				const deliverySeq = await succeed(generation, uploaded.imageId);
				logFor(generation).info(
					{
						attempt: number,
						imageId: uploaded.imageId,
						totalMs: clock.now().getTime() - generation.createdAt.getTime(),
					},
					'generation succeeded',
				);
				await tell(generation, {
					status: 'succeeded',
					imageId: uploaded.imageId,
					imageUrl: ports.imageHost.url(uploaded.imageId),
					deliverySeq,
				});
			} else if (number < maxAttempts) {
				queue.schedule(() => run(generation, number + 1));
			} else {
				await end(generation, 'failed');
				logFor(generation).warn({ attempts: number }, 'generation failed');
				await tell(generation, { status: 'failed' });
			}
		} catch (err) {
			// Left pending in the database; the next start resumes it or gives up on it.
			logFor(generation).error({ err }, 'generation not completed');
		}
	};

	const manualSubject = async (trigger: ManualTrigger): Promise<Subject> => {
		const subjectName = bareName(trigger.name);
		const recipient = await ports.twitchUsers.lookupByLogin(subjectName).catch((err: unknown) => {
			throw new RecipientLookupError(subjectName, err);
		});
		if (recipient) await people.remember(recipient);
		return {
			subjectName,
			recipient,
			style: (await styles.inUse(trigger.style)) ?? (await styles.pick()),
			columns: { requester_user_id: trigger.requester?.id ?? null },
		};
	};

	const subscriptionSubject = async (trigger: SubscriptionTrigger): Promise<Subject> => ({
		subjectName: trigger.recipient?.displayName ?? ANONYMOUS,
		recipient: trigger.recipient,
		style: await styles.pick(),
		columns: {
			twitch_message_id: trigger.messageId,
			gifter_user_id: trigger.gifter?.id ?? null,
			community_gift_id: trigger.communityGiftId,
			gift_total: trigger.giftTotal,
			sub_tier: trigger.subTier,
			months: trigger.months,
		},
	});

	return {
		async submit(trigger) {
			const subject = await (trigger.kind === 'manual' ? manualSubject(trigger) : subscriptionSubject(trigger));
			const { subjectName, recipient, style } = subject;

			// Subscription Triggers were checked by `decideTrigger` before they got here.
			if (trigger.kind === 'manual' && (await unwanted({ trigger, subjectName, recipient }))) {
				await recordSkip({ trigger, subjectName, recipient }, 'opted_out');
				logger.info({ kind: trigger.kind, subjectName, reason: 'opted_out' }, 'trigger skipped');
				return { status: 'skipped', reason: 'opted_out' };
			}
			const { meaning, theme } = await interpretation(subjectName, recipient);
			const createdAt = clock.now();

			const row = await db
				.insertInto('generations')
				.values({
					trigger_kind: trigger.kind,
					source: trigger.source,
					subject_name: subjectName,
					recipient_user_id: recipient?.id ?? null,
					meaning,
					theme,
					style: style.keyword,
					style_revision_id: style.revisionId,
					status: 'pending',
					created_at: createdAt,
					...subject.columns,
				})
				.onConflict((oc) => oc.column('twitch_message_id').doNothing())
				.returning('id')
				.executeTakeFirst();
			if (!row) return { status: 'duplicate' };
			const { id } = row;
			logFor({ id, subjectName }).info(
				{
					kind: trigger.kind,
					source: trigger.source,
					recipient: recipient?.login ?? null,
					gifter: trigger.kind === 'manual' ? null : (trigger.gifter?.login ?? null),
					style: style.keyword,
					theme,
					hasMeaning: meaning !== null,
				},
				'generation accepted',
			);

			queue.schedule(() => run({ id, trigger, subjectName, recipient, style, meaning, theme, createdAt }, 1));
			return { status: 'accepted', generationId: id };
		},
		async knows(messageId) {
			const row = await db
				.selectFrom('generations')
				.select('id')
				.where('twitch_message_id', '=', messageId)
				.executeTakeFirst();
			return row !== undefined;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		idle: queue.idle,
		async stop(graceMs) {
			queue.stop();
			if (graceMs <= 0) return;
			let cancel = () => {};
			const expired = new Promise<'expired'>((resolve) => {
				cancel = clock.after(graceMs, async () => resolve('expired'));
			});
			const outcome = await Promise.race([queue.idle(), expired]);
			cancel();
			if (outcome === 'expired') logger.warn({ graceMs }, 'generations still running at shutdown are left pending');
		},
		async finishedBetween(since, until) {
			const rows = await db
				.selectFrom('generations')
				.selectAll()
				.where('status', 'in', ['succeeded', 'failed'])
				.where('completed_at', '>=', since)
				.where('completed_at', '<=', until)
				.orderBy('id')
				.execute();
			const found: FinishedGeneration[] = [];
			for (const row of rows) {
				const generation = await rebuild(row);
				if (!generation) continue;
				found.push(
					finished(
						generation,
						row.status === 'succeeded' && row.image_id !== null && row.delivery_seq !== null
							? {
									status: 'succeeded',
									imageId: row.image_id,
									imageUrl: ports.imageHost.url(row.image_id),
									deliverySeq: row.delivery_seq,
								}
							: { status: 'failed' },
					),
				);
			}
			return found;
		},
		async resume() {
			const now = clock.now();
			const pending = await db
				.selectFrom('generations')
				.selectAll()
				.where('status', '=', 'pending')
				.orderBy('id')
				.execute();
			const ended: FinishedGeneration[] = [];

			for (const row of pending) {
				const generation = await rebuild(row);
				if (!generation) {
					await db
						.updateTable('generations')
						.set({ status: 'failed', completed_at: now })
						.where('id', '=', row.id)
						.execute();
					logFor({ id: row.id, subjectName: row.subject_name }).warn(
						`pending generation marked failed: no ${row.trigger_kind} trigger to rebuild`,
					);
					continue;
				}
				const reason = await skipIfUnwanted(generation);
				if (reason) {
					ended.push(finished(generation, { status: 'skipped', reason }));
					continue;
				}
				const made = await db
					.selectFrom('attempts')
					.select((eb) => eb.fn.countAll<string>().as('count'))
					.where('generation_id', '=', row.id)
					.executeTakeFirstOrThrow();
				const next = Number(made.count) + 1;
				const tooOld = row.created_at.getTime() < now.getTime() - RESUME_WINDOW_MS;
				if (tooOld || next > maxAttempts) {
					await end(generation, 'failed');
					logFor(generation).warn(`pending generation given up on: ${tooOld ? 'too old' : 'no attempts left'}`);
					ended.push(finished(generation, { status: 'failed' }));
					continue;
				}
				logFor(generation).info({ attempt: next }, 'resuming pending generation');
				queue.schedule(() => run(generation, next));
			}
			return ended;
		},
	};
}
