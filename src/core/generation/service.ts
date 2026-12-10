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
import { findStyle, randomStyle, type Style } from './styles.ts';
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
	/** Drops Generations still waiting for the rate limit; they stay pending in the database. */
	stop(): void;
	/**
	 * For startup: queues the Generations a previous run left pending, continuing from the Attempts they already made.
	 * Ones too old to be worth making, or that cannot be continued, are marked failed without telling subscribers.
	 */
	resume(): Promise<void>;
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
	optOuts: PersonList;
	bannedGifters: PersonList;
	skippedTriggers: SkippedTriggers;
}

interface Job {
	id: number;
	trigger: Trigger;
	subjectName: string;
	recipient: TwitchUser | null;
	style: Style;
	meaning: string | null;
	theme: string | null;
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

// A pending Generation older than this at startup is given up on.
const RESUME_WINDOW_MS = 10 * 60_000;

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
	optOuts,
	bannedGifters,
	skippedTriggers,
}: GenerationDeps): GenerationService {
	const { clock } = ports;
	const queue = createRateLimiter(clock, imagesPerMinute, 60_000);
	const listeners = new Set<GenerationListener>();

	/** Uploads within one Attempt, so a host hiccup does not throw a good image away. Rejects with the last error. */
	const upload = async (image: Uint8Array, generationId: number) => {
		for (let tries = 1; ; tries++) {
			try {
				return await ports.imageHost.upload(image, { generationId });
			} catch (err) {
				if (tries >= UPLOAD_TRIES) throw err;
				logger.warn({ err, generationId, tries }, 'upload failed, trying again');
			}
		}
	};

	/** One run of the pipeline: text model, image model, upload. Never rejects; the row says how it went. */
	const attempt = async (job: Job, number: number): Promise<{ imageId: string } | undefined> => {
		const retry = number > 1;
		const startedAt = clock.now();
		const record: AttemptRecord = {
			generation_id: job.id,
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
				subjectName: job.subjectName,
				meaning: job.meaning,
				theme: job.theme,
				style: job.style,
				retry,
			});
			const text = await timed('text', () => ports.textModel.complete(request));
			const prompt = text.text;
			record.prompt = prompt;
			record.text_model = text.model;
			record.text_input_tokens = text.usage?.inputTokens ?? null;
			record.text_output_tokens = text.usage?.outputTokens ?? null;

			const image = await timed('image', () => ports.imageModel.generate(prompt));
			record.image_model = image.model;
			record.image_input_tokens = image.usage?.inputTokens ?? null;
			record.image_output_tokens = image.usage?.outputTokens ?? null;

			uploaded = await timed('upload', () => upload(image.image, job.id));
			record.outcome = 'succeeded';
		} catch (err) {
			record.failure_stage = stage;
			record.failure_reason = err instanceof Error ? err.message : String(err);
			logger.warn({ err, generationId: job.id, attempt: number, stage }, 'attempt failed');
		}
		record.finished_at = clock.now();
		await db.insertInto('attempts').values(record).execute();
		return uploaded;
	};

	const succeed = (job: Job, imageId: string) =>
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
				.where('id', '=', job.id)
				.returning('delivery_seq')
				.executeTakeFirstOrThrow();
			return row.delivery_seq!;
		});

	const fail = (job: Job) =>
		db
			.updateTable('generations')
			.set({ status: 'failed', completed_at: clock.now() })
			.where('id', '=', job.id)
			.execute();

	const tell = async (job: Job, result: FinishedGeneration['result']) => {
		const finished: FinishedGeneration = {
			id: job.id,
			trigger: job.trigger,
			subjectName: job.subjectName,
			recipient: job.recipient,
			style: job.style.keyword,
			theme: job.theme,
			result,
		};
		for (const listener of listeners) {
			try {
				await listener(finished);
			} catch (err) {
				logger.error({ err, generationId: job.id }, 'generation listener failed');
			}
		}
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
	}: Pick<Job, 'trigger' | 'subjectName' | 'recipient'>): Promise<Unwanted | null> => {
		// A name-only row holds a login, which a display name need not match.
		if (await optOuts.has({ id: recipient?.id ?? null, login: recipient?.login ?? subjectName })) return 'opted_out';
		const gift = trigger.kind === 'sub_gift' || trigger.kind === 'community_sub_gift';
		if (gift && trigger.gifter && (await bannedGifters.has(trigger.gifter))) return 'banned_gifter';
		return null;
	};

	const recordSkip = (
		{ trigger, subjectName, recipient }: Pick<Job, 'trigger' | 'subjectName' | 'recipient'>,
		reason: Unwanted,
	) =>
		skippedTriggers.record({
			trigger_kind: trigger.kind,
			source: trigger.source,
			twitch_message_id: trigger.kind === 'manual' ? null : trigger.messageId,
			subject_name: subjectName,
			recipient_user_id: recipient?.id ?? null,
			gifter_user_id: trigger.kind === 'manual' ? null : (trigger.gifter?.id ?? null),
			requester_user_id: trigger.kind === 'manual' ? (trigger.requester?.id ?? null) : null,
			reason,
		});

	/** Ends the Generation as skipped when it is no longer wanted. True when it did. */
	const endIfUnwanted = async (job: Job): Promise<boolean> => {
		const reason = await unwanted(job);
		if (!reason) return false;
		await db
			.updateTable('generations')
			.set({ status: 'skipped', completed_at: clock.now() })
			.where('id', '=', job.id)
			.execute();
		await recordSkip(job, reason);
		logger.info({ generationId: job.id, reason }, 'generation skipped: no longer wanted');
		await tell(job, { status: 'skipped', reason });
		return true;
	};

	/** Makes Attempt `number`; when it fails and Attempts remain, the Retry goes back through the queue. */
	const run = async (job: Job, number: number) => {
		try {
			if (await endIfUnwanted(job)) return;
			const uploaded = await attempt(job, number);
			if (uploaded) {
				const deliverySeq = await succeed(job, uploaded.imageId);
				logger.info({ generationId: job.id, imageId: uploaded.imageId }, 'generation succeeded');
				await tell(job, {
					status: 'succeeded',
					imageId: uploaded.imageId,
					imageUrl: ports.imageHost.url(uploaded.imageId),
					deliverySeq,
				});
			} else if (number < maxAttempts) {
				queue.schedule(() => run(job, number + 1));
			} else {
				await fail(job);
				await tell(job, { status: 'failed' });
			}
		} catch (err) {
			// Left pending in the database.
			logger.error({ err, generationId: job.id }, 'generation not completed');
		}
	};

	const manualSubject = async (trigger: ManualTrigger): Promise<Subject> => {
		const subjectName = trigger.name.replace(/^@/, '');
		const recipient = await ports.twitchUsers.lookupByLogin(subjectName).catch((err: unknown) => {
			throw new RecipientLookupError(subjectName, err);
		});
		if (recipient) await people.remember(recipient);
		return {
			subjectName,
			recipient,
			style: findStyle(trigger.style) ?? randomStyle(),
			columns: { requester_user_id: trigger.requester?.id ?? null },
		};
	};

	const subscriptionSubject = (trigger: SubscriptionTrigger): Subject => ({
		subjectName: trigger.recipient?.displayName ?? ANONYMOUS,
		recipient: trigger.recipient,
		style: randomStyle(),
		columns: {
			twitch_message_id: trigger.messageId,
			gifter_user_id: trigger.gifter?.id ?? null,
			community_gift_id: trigger.communityGiftId,
			sub_tier: trigger.subTier,
			months: trigger.months,
		},
	});

	return {
		async submit(trigger) {
			const subject = trigger.kind === 'manual' ? await manualSubject(trigger) : subscriptionSubject(trigger);
			const { subjectName, recipient, style } = subject;

			// Subscription Triggers were checked by `decideTrigger` before they got here.
			if (trigger.kind === 'manual' && (await unwanted({ trigger, subjectName, recipient }))) {
				await recordSkip({ trigger, subjectName, recipient }, 'opted_out');
				return { status: 'skipped', reason: 'opted_out' };
			}
			const { meaning, theme } = await interpretation(subjectName, recipient);

			const row = await db
				.insertInto('generations')
				.values({
					trigger_kind: trigger.kind,
					source: trigger.source,
					subject_name: subjectName,
					recipient_user_id: recipient?.id ?? null,
					theme,
					style: style.keyword,
					status: 'pending',
					created_at: clock.now(),
					...subject.columns,
				})
				.onConflict((oc) => oc.column('twitch_message_id').doNothing())
				.returning('id')
				.executeTakeFirst();
			if (!row) return { status: 'duplicate' };
			const { id } = row;

			queue.schedule(() => run({ id, trigger, subjectName, recipient, style, meaning, theme }, 1));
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
		stop: queue.stop,
		async resume() {
			const now = clock.now();
			const pending = await db
				.selectFrom('generations')
				.selectAll()
				.where('status', '=', 'pending')
				.orderBy('id')
				.execute();
			const giveUp = async (id: number, why: string) => {
				await db.updateTable('generations').set({ status: 'failed', completed_at: now }).where('id', '=', id).execute();
				logger.warn({ generationId: id }, `pending generation marked failed: ${why}`);
			};

			for (const row of pending) {
				const [recipient, requester, gifter] = await Promise.all([
					knownUser(row.recipient_user_id),
					knownUser(row.requester_user_id),
					knownUser(row.gifter_user_id),
				]);
				const trigger = restoreTrigger(row, { recipient, requester, gifter });
				if (!trigger) {
					await giveUp(row.id, `cannot restore a ${row.trigger_kind} trigger`);
					continue;
				}
				const { meaning } = await interpretation(row.subject_name, recipient);
				const job: Job = {
					id: row.id,
					trigger,
					subjectName: row.subject_name,
					recipient,
					style: findStyle(row.style) ?? randomStyle(),
					meaning,
					theme: row.theme,
				};
				if (await endIfUnwanted(job)) continue;
				if (row.created_at.getTime() < now.getTime() - RESUME_WINDOW_MS) {
					await giveUp(row.id, 'too old');
					continue;
				}
				const made = await db
					.selectFrom('attempts')
					.select((eb) => eb.fn.countAll<string>().as('count'))
					.where('generation_id', '=', row.id)
					.executeTakeFirstOrThrow();
				const next = Number(made.count) + 1;
				if (next > maxAttempts) {
					await giveUp(row.id, 'no attempts left');
					continue;
				}
				logger.info({ generationId: row.id, attempt: next }, 'resuming pending generation');
				queue.schedule(() => run(job, next));
			}
		},
	};
}
