import { sql } from 'kysely';
import type { Db } from '../../db/database.ts';
import { createPeople } from '../people.ts';
import type { Clock } from '../ports.ts';
import { isTwitchLogin, type TwitchUser } from '../twitch.ts';
import { classifyImage, type ImageVerdict } from './filter.ts';
import { LOOKUP_BATCH_SIZE, type ImageListing, type TwitchDirectory } from './ports.ts';

/** What the old bot kept in its JSON files. Names are logins as the old bot stored them. */
export interface OldData {
	/** `ignore.json`. */
	optOuts: string[];
	/** `meanings.json`: name to Meaning. */
	meanings: Record<string, string>;
	/** `bannedGifters.json`: broadcaster login to Gifter logins. */
	bannedGifters: Record<string, string[]>;
	/** `themes.json`: broadcaster login to Theme. */
	themes: Record<string, string>;
}

export interface ImportInput {
	broadcasterId: string;
	/** The login the old bot knew the Broadcaster by. Null: the current login of `broadcasterId`. */
	broadcasterLogin: string | null;
	oldData: OldData;
	adminLogins: string[];
	/** Work out the summary, write nothing. */
	dryRun: boolean;
}

export interface ImportDeps {
	db: Db;
	clock: Clock;
	images: ImageListing;
	twitch: TwitchDirectory;
}

export interface ListSummary {
	added: number;
	alreadyPresent: number;
	/** Names among the added that are no Twitch account and were kept by name. */
	nameOnly: string[];
}

export interface ImportSummary {
	dryRun: boolean;
	broadcasterLogin: string;
	images: {
		listed: number;
		imported: number;
		alreadyImported: number;
		skippedTest: number;
		/** Other channels' images, the new bot's own, and images without metadata. */
		skippedOtherChannel: number;
		skippedNoName: number;
		/** Imported for a name that is no Twitch account. */
		nameOnly: number;
	};
	optOuts: ListSummary;
	bannedGifters: ListSummary;
	meanings: ListSummary;
	admins: {
		added: number;
		alreadyPresent: number;
		/** Not Twitch accounts, so not made Bot Admins. */
		unresolved: string[];
	};
	/** `kept_existing`: the database already has a different Theme, which stays. */
	theme: 'set' | 'unchanged' | 'kept_existing' | 'none';
}

const normalise = (name: string) => name.trim().replace(/^[@#]/, '').toLowerCase();
const unique = (names: string[]) => [...new Set(names.map(normalise).filter(Boolean))];

/** The entry of a per-broadcaster file that belongs to `login`. */
function forBroadcaster<T>(record: Record<string, T>, login: string): T | undefined {
	return Object.entries(record).find(([key]) => normalise(key) === login)?.[1];
}

async function resolve(twitch: TwitchDirectory, names: string[]): Promise<Map<string, TwitchUser>> {
	// One malformed login fails a whole Helix call; such names cannot be accounts anyway.
	const logins = [...new Set(names)].filter(isTwitchLogin);
	const accounts = new Map<string, TwitchUser>();
	for (let i = 0; i < logins.length; i += LOOKUP_BATCH_SIZE) {
		for (const user of await twitch.byLogins(logins.slice(i, i + LOOKUP_BATCH_SIZE))) {
			accounts.set(user.login.toLowerCase(), user);
		}
	}
	return accounts;
}

// One statement can carry 65535 values at most; the real import has tens of thousands of rows.
async function inBatches<T>(rows: T[], write: (batch: T[]) => Promise<unknown>, size = 1000): Promise<void> {
	for (let from = 0; from < rows.length; from += size) await write(rows.slice(from, from + size));
}

/**
 * Brings the old bot's Sweatlings and settings into the database. Safe to run again: whatever is
 * already there is left as it is.
 */
export async function runImport({ db, clock, images, twitch }: ImportDeps, input: ImportInput): Promise<ImportSummary> {
	const broadcasterLogin = normalise(input.broadcasterLogin ?? (await twitch.byId(input.broadcasterId))?.login ?? '');
	if (!broadcasterLogin) {
		throw new Error(
			`TWITCH_BROADCASTER_ID ${input.broadcasterId} is not a Twitch account; give the Broadcaster's login instead.`,
		);
	}

	const summary: ImportSummary = {
		dryRun: input.dryRun,
		broadcasterLogin,
		images: {
			listed: 0,
			imported: 0,
			alreadyImported: 0,
			skippedTest: 0,
			skippedOtherChannel: 0,
			skippedNoName: 0,
			nameOnly: 0,
		},
		optOuts: { added: 0, alreadyPresent: 0, nameOnly: [] },
		bannedGifters: { added: 0, alreadyPresent: 0, nameOnly: [] },
		meanings: { added: 0, alreadyPresent: 0, nameOnly: [] },
		admins: { added: 0, alreadyPresent: 0, unresolved: [] },
		theme: 'none',
	};

	const kept = new Map<string, { id: string; uploaded: Date; verdict: ImageVerdict & { keep: true } }>();
	for await (const image of images.list()) {
		summary.images.listed++;
		const verdict = classifyImage(image.meta, broadcasterLogin);
		if (verdict.keep) kept.set(image.id, { id: image.id, uploaded: image.uploaded, verdict });
		else if (verdict.reason === 'test') summary.images.skippedTest++;
		else if (verdict.reason === 'no_name') summary.images.skippedNoName++;
		else summary.images.skippedOtherChannel++;
	}
	const sweatlings = [...kept.values()].sort(
		(a, b) => a.uploaded.getTime() - b.uploaded.getTime() || (a.id < b.id ? -1 : 1),
	);

	const optOuts = unique(input.oldData.optOuts);
	const bannedGifters = unique(forBroadcaster(input.oldData.bannedGifters, broadcasterLogin) ?? []);
	const meanings = new Map(
		Object.entries(input.oldData.meanings)
			.map(([name, meaning]) => [normalise(name), meaning.trim()] as const)
			.filter(([name, meaning]) => name && meaning),
	);
	const admins = unique(input.adminLogins);
	const theme = forBroadcaster(input.oldData.themes, broadcasterLogin)?.trim() || null;

	const accounts = await resolve(twitch, [
		...sweatlings.map((s) => normalise(s.verdict.subjectName)),
		...optOuts,
		...bannedGifters,
		...meanings.keys(),
		...admins,
	]);

	const write = !input.dryRun;
	const now = clock.now();

	const apply = async (q: Db) => {
		// Rows about a person reference `users`.
		const people = createPeople(q, clock);
		const remember = async (users: TwitchUser[]) => {
			if (write) await inBatches(users, (batch) => people.remember(...batch));
		};

		const imported = new Set(
			(await q.selectFrom('generations').select('image_id').where('image_id', 'is not', null).execute()).map(
				(row) => row.image_id,
			),
		);
		const fresh = sweatlings.filter((s) => !imported.has(s.id));
		summary.images.alreadyImported = sweatlings.length - fresh.length;
		summary.images.imported = fresh.length;
		const recipients = fresh.map((s) => accounts.get(normalise(s.verdict.subjectName)) ?? null);
		summary.images.nameOnly = recipients.filter((recipient) => recipient === null).length;
		await remember([...new Map(recipients.filter((r) => r !== null).map((r) => [r.id, r])).values()]);
		if (write && fresh.length > 0) {
			const rows = fresh.map(({ id, uploaded, verdict }, i) => ({
				trigger_kind: verdict.triggerKind,
				source: 'import' as const,
				subject_name: verdict.subjectName,
				recipient_user_id: recipients[i]?.id ?? null,
				theme: verdict.theme,
				style: verdict.style,
				status: 'succeeded' as const,
				image_id: id,
				created_at: uploaded,
				completed_at: uploaded,
			}));
			await inBatches(rows, (batch) => q.insertInto('generations').values(batch).execute());
			// Imported Sweatlings take the delivery sequence numbers from 0 downwards, newest upload first: below
			// everything the bot makes itself (1 and up), whenever the import runs. All are renumbered, so a later
			// run with more images keeps upload order. Cleared first: the column is unique.
			await q.updateTable('generations').set({ delivery_seq: null }).where('source', '=', 'import').execute();
			await sql`
				update generations g set delivery_seq = ranked.position - ranked.total
				from (
					select id, row_number() over (order by created_at, image_id) as position, count(*) over () as total
					from generations where source = 'import'
				) ranked
				where g.id = ranked.id
			`.execute(q);
		}

		const importList = async (table: 'opt_outs' | 'banned_gifters', names: string[], result: ListSummary) => {
			const rows = await q.selectFrom(table).select(['twitch_user_id', 'login']).execute();
			const listed = new Set(rows.flatMap((row) => [row.twitch_user_id, row.login]));
			const added: TwitchUser[] = [];
			for (const name of names) {
				const account = accounts.get(name);
				// A name kept by an earlier run still blocks that name; it is not converted.
				if (listed.has(name) || (account && listed.has(account.id))) result.alreadyPresent++;
				else if (account) added.push(account);
				else result.nameOnly.push(name);
			}
			result.added = added.length + result.nameOnly.length;
			await remember(added);
			if (!write || result.added === 0) return;
			const additions = [
				...added.map((user) => ({ twitch_user_id: user.id, login: null })),
				...result.nameOnly.map((login) => ({ twitch_user_id: null, login })),
			].map((key) => ({ ...key, added_by: 'import' as const, added_by_user_id: null, added_at: now }));
			await inBatches(additions, (batch) => q.insertInto(table).values(batch).execute());
		};
		await importList('opt_outs', optOuts, summary.optOuts);
		await importList('banned_gifters', bannedGifters, summary.bannedGifters);

		{
			const rows = await q.selectFrom('meanings').select(['twitch_user_id', 'name']).execute();
			const known = new Set(rows.flatMap((row) => [row.twitch_user_id, row.name]));
			const values: { twitch_user_id: string | null; name: string | null; meaning: string }[] = [];
			const owners: TwitchUser[] = [];
			for (const [name, meaning] of meanings) {
				const account = accounts.get(name);
				if (known.has(name) || (account && known.has(account.id))) {
					summary.meanings.alreadyPresent++;
				} else if (account) {
					owners.push(account);
					values.push({ twitch_user_id: account.id, name: null, meaning });
				} else {
					summary.meanings.nameOnly.push(name);
					values.push({ twitch_user_id: null, name, meaning });
				}
			}
			summary.meanings.added = values.length;
			await remember(owners);
			if (write && values.length > 0) {
				await q
					.insertInto('meanings')
					.values(values.map((value) => ({ ...value, set_by_user_id: null, set_at: now })))
					.execute();
			}
		}

		{
			const rows = await q.selectFrom('bot_admins').select('twitch_user_id').execute();
			const current = new Set([input.broadcasterId, ...rows.map((row) => row.twitch_user_id)]);
			const added: TwitchUser[] = [];
			for (const name of admins) {
				const account = accounts.get(name);
				// `bot_admins` is keyed by account only: a name that is none cannot be a Bot Admin.
				if (!account) summary.admins.unresolved.push(name);
				else if (current.has(account.id)) summary.admins.alreadyPresent++;
				else added.push(account);
			}
			summary.admins.added = added.length;
			await remember(added);
			if (write && added.length > 0) {
				await q
					.insertInto('bot_admins')
					.values(
						added.map((user) => ({
							twitch_user_id: user.id,
							added_by: 'import' as const,
							added_by_user_id: null,
							added_at: now,
						})),
					)
					.execute();
			}
		}

		if (theme !== null) {
			const current = (await q.selectFrom('settings').select('theme').executeTakeFirstOrThrow()).theme;
			summary.theme = current === theme ? 'unchanged' : current === null ? 'set' : 'kept_existing';
			if (write && summary.theme === 'set') {
				await q.updateTable('settings').set({ theme, theme_updated_at: now }).execute();
			}
		}
	};

	if (write) {
		await db.transaction().execute(apply);
	} else {
		await apply(db);
	}
	return summary;
}

const names = (list: string[]) => (list.length > 0 ? `: ${list.join(', ')}` : '');

const listLine = (label: string, list: ListSummary) =>
	`${label}: ${list.added} added, ${list.alreadyPresent} already present; ` +
	`${list.nameOnly.length} of the added kept by name only (no such Twitch account)${names(list.nameOnly)}`;

const THEME: Record<ImportSummary['theme'], string> = {
	set: 'set from the old file',
	unchanged: 'already the same',
	kept_existing: 'the database already has a different Theme, which was kept',
	none: 'none in the old file',
};

/** The summary as the Operator reads it. */
export function formatSummary(summary: ImportSummary): string {
	const { images, admins } = summary;
	return [
		summary.dryRun ? 'Dry run: nothing was written. A real run would do this:' : 'Import finished.',
		`Broadcaster login: ${summary.broadcasterLogin}`,
		`Images listed on Cloudflare: ${images.listed}`,
		`  imported as Sweatlings: ${images.imported} (${images.nameOnly} for a name that is no Twitch account)`,
		`  already imported: ${images.alreadyImported}`,
		`  skipped: ${images.skippedTest} test, ${images.skippedOtherChannel} not this Broadcaster's, ${images.skippedNoName} without a name`,
		listLine('Opt-outs', summary.optOuts),
		listLine('Banned Gifters', summary.bannedGifters),
		listLine('Meanings', summary.meanings),
		`Bot Admins: ${admins.added} added, ${admins.alreadyPresent} already present; ` +
			`${admins.unresolved.length} skipped (no such Twitch account)${names(admins.unresolved)}`,
		`Theme: ${THEME[summary.theme]}`,
	].join('\n');
}
