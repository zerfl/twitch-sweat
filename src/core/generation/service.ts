import { sql, type Insertable } from 'kysely';
import type { Logger } from 'pino';
import type { Db } from '../../db/database.ts';
import type { AttemptsTable, GenerationsTable } from '../../db/schema.ts';
import type { People } from '../people.ts';
import type { PersonList } from '../person-list.ts';
import type { Ports } from '../ports.ts';
import type { SkippedTriggers } from '../skipped-triggers.ts';
import type { TwitchUser } from '../twitch.ts';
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
		| { status: 'failed' };
}

export type GenerationListener = (generation: FinishedGeneration) => Promise<void> | void;

export interface GenerationService {
	/** Records the Generation as pending and queues it. Resolves once it is recorded, not when it is finished. */
	submit(trigger: Trigger): Promise<Submission>;
	/** Calls `listener` with every Generation that ends, succeeded or failed. Returns the unsubscribe function. */
	subscribe(listener: GenerationListener): () => void;
	/** Resolves once no Generation is running and listeners have been told. One waiting for the rate limit is not running. */
	idle(): Promise<void>;
	/** Drops Generations still waiting for the rate limit; they stay pending in the database. */
	stop(): void;
}

export interface GenerationDeps {
	db: Db;
	ports: Ports;
	people: People;
	logger: Logger;
	/** Attempts started per minute, across all Generations. */
	imagesPerMinute: number;
	optOuts: PersonList;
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

export function createGenerationService({
	db,
	ports,
	people,
	logger,
	imagesPerMinute,
	optOuts,
	skippedTriggers,
}: GenerationDeps): GenerationService {
	const { clock } = ports;
	const queue = createRateLimiter(clock, imagesPerMinute, 60_000);
	const listeners = new Set<GenerationListener>();

	// Meaning and Theme for a Generation. Nothing stores them yet; look them up here.
	const interpretation = async (_subjectName: string, _recipient: TwitchUser | null) => ({
		meaning: null as string | null,
		theme: null as string | null,
	});

	/** One run of the pipeline: text model, image model, upload. Never rejects; the row says how it went. */
	const attempt = async (job: Job, number: number): Promise<{ imageId: string } | undefined> => {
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
			});
			const text = await timed('text', () => ports.textModel.complete(request));
			record.prompt = text.text;
			record.text_model = text.model;
			record.text_input_tokens = text.usage?.inputTokens ?? null;
			record.text_output_tokens = text.usage?.outputTokens ?? null;

			const image = await timed('image', () => ports.imageModel.generate(text.text));
			record.image_model = image.model;
			record.image_input_tokens = image.usage?.inputTokens ?? null;
			record.image_output_tokens = image.usage?.outputTokens ?? null;

			uploaded = await timed('upload', () => ports.imageHost.upload(image.image, { generationId: job.id }));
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

	const run = async (job: Job) => {
		try {
			const uploaded = await attempt(job, 1);
			if (uploaded) {
				const deliverySeq = await succeed(job, uploaded.imageId);
				logger.info({ generationId: job.id, imageId: uploaded.imageId }, 'generation succeeded');
				await tell(job, {
					status: 'succeeded',
					imageId: uploaded.imageId,
					imageUrl: ports.imageHost.url(uploaded.imageId),
					deliverySeq,
				});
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
		const recipient = await ports.twitchUsers.lookupByLogin(subjectName);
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
			if (trigger.kind === 'manual' && (await optOuts.has({ id: recipient?.id ?? null, login: subjectName }))) {
				await skippedTriggers.record({
					trigger_kind: trigger.kind,
					source: trigger.source,
					subject_name: subjectName,
					recipient_user_id: recipient?.id ?? null,
					requester_user_id: trigger.requester?.id ?? null,
					reason: 'opted_out',
				});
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

			queue.schedule(() => run({ id, trigger, subjectName, recipient, style, meaning, theme }));
			return { status: 'accepted', generationId: id };
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		idle: queue.idle,
		stop: queue.stop,
	};
}
