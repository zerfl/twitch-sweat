// Gives imported Sweatlings the Trigger kind the old bot's log names for them. The log formats and the
// reasoning are in docs/research/old-bot-log.md. A Sweatling is changed only when everything agrees;
// whatever is unclear is left as it is and counted.
import type { Db } from '../../db/database.ts';
import { bareName } from '../names.ts';

/** The old bot's event names and the Trigger kind the new bot gives the same notice. */
const KIND_OF_EVENT: Record<string, string> = {
	onSub: 'sub',
	onResub: 'resub',
	onSubGift: 'sub_gift',
	onCommunitySub: 'community_sub_gift',
	onGiftPaidUpgrade: 'gift_paid_upgrade',
	onPrimePaidUpgrade: 'prime_paid_upgrade',
	onCommunityPayForward: 'pay_it_forward',
	onStandardPayForward: 'pay_it_forward',
};

/** What the old bot wrote into the image's metadata for each kind: a second, independent record. */
const OLD_KIND_OF: Record<string, string> = {
	sub: 'subscribing',
	resub: 'subscribing',
	sub_gift: 'subscribing',
	gift_paid_upgrade: 'subscribing',
	prime_paid_upgrade: 'subscribing',
	community_sub_gift: 'gifting',
	pay_it_forward: 'gifting',
};

/** How long a Trigger may wait for its first Attempt: the old bot queued them behind its rate limit. */
const MAX_WAIT_MS = 30 * 60_000;
/** A failed Attempt is retried at once; older unfinished ones are not what a Retry continues. */
const RETRY_REACH_MS = 10 * 60_000;
/** The first line of an Attempt is sometimes written just before its Trigger line. */
const LATE_TRIGGER_MS = 100;

/**
 * What the log says caused an upload. `none`: no Trigger line, as for a Manual Generation.
 * `unclear`: the lines do not single out one Trigger.
 */
export type LoggedOrigin = { kind: string } | 'none' | 'unclear';

export interface LoggedUpload {
	imageId: string;
	login: string;
	uploadedAt: Date;
	origin: LoggedOrigin;
}

interface Attempt {
	login: string;
	startedAt: number;
	lastLineAt: number;
	origin: LoggedOrigin;
	isRetry: boolean;
	ended: boolean;
}

const LINE = /^\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\] (.*)$/;
const ATTEMPT_LINE = /^\[([A-Za-z0-9_-]{14})\] (\S+) (.*)$/;
const TRIGGER_LINE = /^(on[A-Za-z]+) (\S+) (\S+)(?: \S+)?$/;
const RETRY_LINE = /^\[ERROR\] Attempt \d+ failed, retrying/;
const UPLOADED = /Image uploaded: \S*\/([^/\s]+?)(?:\.\w+)?$/;

/**
 * Reads the old bot's log, fed line by line in file order, and tells what caused each upload whose lines
 * carry an Attempt ID (April 2024 onwards). Lines in older formats are passed over.
 */
export function createLogReader(broadcasterLogin: string) {
	const channel = broadcasterLogin.toLowerCase();
	const attempts = new Map<string, Attempt>();
	const byLogin = new Map<string, Attempt[]>();
	const waiting = new Map<string, { at: number; kind: string }[]>();
	const uploads: LoggedUpload[] = [];
	let lastRetryErrorAt = -Infinity;

	const open = (login: string, at: number) => {
		const mine = (byLogin.get(login) ?? []).filter((a) => at - a.lastLineAt <= RETRY_REACH_MS);
		byLogin.set(login, mine);
		return mine;
	};

	function start(login: string, at: number): Attempt {
		const triggers = (waiting.get(login) ?? []).filter((t) => at - t.at <= MAX_WAIT_MS);
		const unfinished = open(login, at).filter((a) => !a.ended);
		const afterFailure = Math.abs(at - lastRetryErrorAt) <= 1;
		const attempt: Attempt = { login, startedAt: at, lastLineAt: at, origin: 'none', isRetry: false, ended: false };

		if (afterFailure && unfinished.length > 0) {
			// A Retry continues the one Attempt of this person that failed just now.
			attempt.isRetry = true;
			attempt.origin = unfinished.length === 1 && triggers.length === 0 ? unfinished[0]!.origin : 'unclear';
			for (const failed of unfinished) failed.ended = true;
			// A Trigger waiting at the same moment could belong to either: it is used for neither.
			triggers.length = 0;
		} else if (triggers.length > 0) {
			// Several waiting Triggers of one kind are interchangeable; of different kinds they are not.
			const [first] = triggers;
			attempt.origin = triggers.every((t) => t.kind === first!.kind) ? { kind: first!.kind } : 'unclear';
			triggers.shift();
		}
		waiting.set(login, triggers);
		open(login, at).push(attempt);
		return attempt;
	}

	function trigger(login: string, kind: string, at: number) {
		const early = open(login, at).find(
			(a) => !a.isRetry && a.origin === 'none' && at - a.startedAt <= LATE_TRIGGER_MS && !a.ended,
		);
		if (early) early.origin = { kind };
		else waiting.set(login, [...(waiting.get(login) ?? []), { at, kind }]);
	}

	return {
		line(text: string): void {
			const stamped = LINE.exec(text);
			if (!stamped) return;
			const at = Date.parse(stamped[1]!);
			const rest = stamped[2]!;

			const attemptLine = ATTEMPT_LINE.exec(rest);
			if (attemptLine) {
				const [, id, user, message] = attemptLine;
				const login = user!.toLowerCase();
				const attempt = attempts.get(id!) ?? start(login, at);
				attempts.set(id!, attempt);
				attempt.lastLineAt = at;
				const uploaded = UPLOADED.exec(message!);
				if (uploaded) {
					attempt.ended = true;
					uploads.push({ imageId: uploaded[1]!, login, uploadedAt: new Date(at), origin: attempt.origin });
				}
				return;
			}
			if (RETRY_LINE.test(rest)) {
				lastRetryErrorAt = at;
				return;
			}
			const triggerLine = TRIGGER_LINE.exec(rest);
			if (triggerLine && triggerLine[2]!.toLowerCase() === channel) {
				const kind = KIND_OF_EVENT[triggerLine[1]!];
				if (kind) trigger(triggerLine[3]!.toLowerCase(), kind, at);
				return;
			}
			// A restart forgets everything that was waiting or running.
			if (rest.startsWith('Using token file')) {
				waiting.clear();
				byLogin.clear();
			}
		},
		uploads: () => uploads,
	};
}

export interface TriggerKindSummary {
	dryRun: boolean;
	imported: number;
	/** Per new Trigger kind: Sweatlings given it by this run. */
	changed: Record<string, number>;
	/** Already had the kind the log names: an earlier run. */
	alreadyChanged: number;
	/** No Trigger line in the log and stored as `manual`: both records agree, nothing to change. */
	manualConfirmed: number;
	/** Left as they are, by reason. */
	left: {
		/** No upload with this image ID in the part of the log that was read. */
		notInLog: number;
		/** The log does not single out one Trigger for the upload. */
		unclearInLog: number;
		/** The log shows no Trigger line, yet the Sweatling is not stored as `manual`. */
		noTriggerLine: number;
		/** The kind stored with the image contradicts the event the log names. */
		kindsDisagree: number;
		/** The name in the log is not the Sweatling's Subject Name. */
		nameDiffers: number;
		/** Logged and stored upload times are more than five minutes apart. */
		timeDiffers: number;
	};
}

const UPLOAD_TIME_TOLERANCE_MS = 5 * 60_000;

/** Applies what the log says to the imported Sweatlings, in one transaction. Running it again changes nothing. */
export async function importTriggerKinds(
	db: Db,
	uploads: LoggedUpload[],
	{ dryRun }: { dryRun: boolean },
): Promise<TriggerKindSummary> {
	const summary: TriggerKindSummary = {
		dryRun,
		imported: 0,
		changed: {},
		alreadyChanged: 0,
		manualConfirmed: 0,
		left: { notInLog: 0, unclearInLog: 0, noTriggerLine: 0, kindsDisagree: 0, nameDiffers: 0, timeDiffers: 0 },
	};
	// An image ID logged twice cannot be trusted either time.
	const logged = new Map<string, LoggedUpload | 'twice'>();
	for (const upload of uploads) logged.set(upload.imageId, logged.has(upload.imageId) ? 'twice' : upload);

	await db.transaction().execute(async (q) => {
		const sweatlings = await q
			.selectFrom('generations')
			.select(['id', 'image_id', 'subject_name', 'trigger_kind', 'created_at'])
			.where('source', '=', 'import')
			.execute();
		summary.imported = sweatlings.length;

		const changes = new Map<string, number[]>();
		for (const sweatling of sweatlings) {
			const upload = logged.get(sweatling.image_id ?? '');
			if (upload === undefined) summary.left.notInLog++;
			else if (upload === 'twice' || upload.origin === 'unclear') summary.left.unclearInLog++;
			else if (bareName(sweatling.subject_name).toLowerCase() !== upload.login) summary.left.nameDiffers++;
			else if (Math.abs(sweatling.created_at.getTime() - upload.uploadedAt.getTime()) > UPLOAD_TIME_TOLERANCE_MS)
				summary.left.timeDiffers++;
			else if (upload.origin === 'none') {
				if (sweatling.trigger_kind === 'manual') summary.manualConfirmed++;
				else summary.left.noTriggerLine++;
			} else {
				const { kind } = upload.origin;
				if (sweatling.trigger_kind === kind) summary.alreadyChanged++;
				else if (sweatling.trigger_kind !== OLD_KIND_OF[kind]) summary.left.kindsDisagree++;
				else changes.set(kind, [...(changes.get(kind) ?? []), sweatling.id]);
			}
		}

		for (const [kind, ids] of changes) {
			summary.changed[kind] = ids.length;
			if (dryRun) continue;
			for (let i = 0; i < ids.length; i += 5000) {
				await q
					.updateTable('generations')
					.set({ trigger_kind: kind })
					.where('source', '=', 'import')
					.where('id', 'in', ids.slice(i, i + 5000))
					.execute();
			}
		}
	});
	return summary;
}

export function formatTriggerKindSummary(summary: TriggerKindSummary): string {
	const total = Object.values(summary.changed).reduce((sum, count) => sum + count, 0);
	const kinds = Object.entries(summary.changed)
		.sort(([, a], [, b]) => b - a)
		.map(([kind, count]) => `    ${kind}: ${count}`);
	const { left } = summary;
	return [
		summary.dryRun ? 'Dry run: nothing was written. A real run would do this:' : 'Trigger kinds imported.',
		`Imported Sweatlings: ${summary.imported}`,
		`  ${summary.dryRun ? 'would be given' : 'given'} their real Trigger kind: ${total}`,
		...kinds,
		`  already had it from an earlier run: ${summary.alreadyChanged}`,
		`  manual, confirmed by the log: ${summary.manualConfirmed}`,
		`  left as they are: ${Object.values(left).reduce((sum, count) => sum + count, 0)}`,
		`    not in the part of the log that was read: ${left.notInLog}`,
		`    the log does not single out one Trigger: ${left.unclearInLog}`,
		`    no Trigger line, but not stored as manual: ${left.noTriggerLine}`,
		`    stored kind contradicts the log: ${left.kindsDisagree}`,
		`    name differs: ${left.nameDiffers}`,
		`    upload time differs: ${left.timeDiffers}`,
	].join('\n');
}
