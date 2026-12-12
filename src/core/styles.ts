import { sql, type Transaction } from 'kysely';
import type { Db } from '../db/database.ts';
import type { Database } from '../db/schema.ts';
import type { Clock } from './ports.ts';

/** A Style as a Generation uses it: one Revision of its wording. */
export interface Style {
	/** What a Manual Generation types to ask for it, and what is stored on the Generation. */
	keyword: string;
	/** How the medium is named in a prompt. */
	name: string;
	description: string;
	revisionId: number;
}

export type StyleChange =
	| 'retired'
	| 'already_retired'
	/** Retiring it would leave no Style for new Generations. */
	| 'last_in_use'
	| 'in_use_again'
	| 'not_retired'
	/** It has no Revision, so there is nothing to generate with. */
	| 'no_wording'
	| 'unknown';

/** The Styles, their Revisions and which are retired. Owns `styles` and `style_revisions`. */
export interface Styles {
	/** A random Style among those in use. Rejects when there is none. */
	pick(): Promise<Style>;
	/** The Style in use with this keyword, in its newest Revision. */
	inUse(keyword: string | null | undefined): Promise<Style | undefined>;
	/** The Style a stored Generation was created with, retired or not. */
	ofGeneration(generation: { style: string | null; style_revision_id: number | null }): Promise<Style | undefined>;
	/** Keywords of the Styles in use, in alphabetical order. */
	keywordsInUse(): Promise<string[]>;
	retire(keyword: string): Promise<StyleChange>;
	unretire(keyword: string): Promise<StyleChange>;
}

/** The one wording of what became of a retire or unretire, for whoever asked. */
export function styleChangeReply(change: StyleChange, keyword: string): string {
	const style = `Style ${keyword.toLowerCase()}`;
	switch (change) {
		case 'retired':
			return `${style} is retired.`;
		case 'already_retired':
			return `${style} is already retired.`;
		case 'last_in_use':
			return `${style} is the last one in use and cannot be retired.`;
		case 'in_use_again':
			return `${style} is in use again.`;
		case 'not_retired':
			return `${style} is not retired.`;
		case 'no_wording':
			return `${style} has no wording and cannot be brought back.`;
		case 'unknown':
			return `There is no ${style}.`;
	}
}

export const stylesInUseReply = (keywords: string[]) => `Styles in use: ${keywords.join(', ')}`;

// Serialises retiring, so two at once cannot both leave the other as the last Style in use.
const RETIRE_LOCK = 7_364_002;

export function createStyles(db: Db, clock: Clock): Styles {
	/** Every Style that has a wording, each in its newest Revision. */
	const newest = (from: Db | Transaction<Database> = db) =>
		from
			.selectFrom('styles as s')
			.innerJoin('style_revisions as r', 'r.style_keyword', 's.keyword')
			.where('r.number', '=', (eb) =>
				eb
					.selectFrom('style_revisions as latest')
					.select((latest) => latest.fn.max('latest.number').as('number'))
					.whereRef('latest.style_keyword', '=', 's.keyword'),
			)
			.select(['s.keyword', 'r.name', 'r.description', 'r.id as revisionId']);

	/** Decides and applies a change to one Style's `retired_at` with no other such change in between. */
	const change = (
		typed: string,
		decide: (
			style: { keyword: string; retired: boolean },
			trx: Transaction<Database>,
		) => Promise<{ outcome: StyleChange; retiredAt?: Date | null }>,
	) =>
		db.transaction().execute(async (trx) => {
			await sql`select pg_advisory_xact_lock(${RETIRE_LOCK})`.execute(trx);
			const keyword = typed.toLowerCase();
			const row = await trx.selectFrom('styles').select('retired_at').where('keyword', '=', keyword).executeTakeFirst();
			if (!row) return 'unknown' as const;
			const { outcome, retiredAt } = await decide({ keyword, retired: row.retired_at !== null }, trx);
			if (retiredAt !== undefined) {
				await trx.updateTable('styles').set({ retired_at: retiredAt }).where('keyword', '=', keyword).execute();
			}
			return outcome;
		});

	const keywordsInUse = async (from: Db | Transaction<Database> = db) => {
		const rows = await newest(from).where('s.retired_at', 'is', null).orderBy('s.keyword').execute();
		return rows.map((row) => row.keyword);
	};

	return {
		async pick() {
			const inUse = await newest().where('s.retired_at', 'is', null).execute();
			const style = inUse[Math.floor(Math.random() * inUse.length)];
			if (!style) throw new Error('No Style is in use');
			return style;
		},
		async inUse(keyword) {
			if (!keyword) return undefined;
			return newest()
				.where('s.retired_at', 'is', null)
				.where('s.keyword', '=', keyword.toLowerCase())
				.executeTakeFirst();
		},
		async ofGeneration({ style, style_revision_id: revisionId }) {
			if (revisionId !== null) {
				return db
					.selectFrom('style_revisions')
					.select(['style_keyword as keyword', 'name', 'description', 'id as revisionId'])
					.where('id', '=', revisionId)
					.executeTakeFirst();
			}
			// Created before Generations recorded their Revision.
			if (style === null) return undefined;
			return newest().where('s.keyword', '=', style.toLowerCase()).executeTakeFirst();
		},
		keywordsInUse: () => keywordsInUse(),
		retire: (typed) =>
			change(typed, async ({ keyword, retired }, trx) => {
				if (retired) return { outcome: 'already_retired' };
				const inUse = await keywordsInUse(trx);
				if (inUse.length === 1 && inUse[0] === keyword) return { outcome: 'last_in_use' };
				return { outcome: 'retired', retiredAt: clock.now() };
			}),
		unretire: (typed) =>
			change(typed, async ({ keyword, retired }, trx) => {
				if (!retired) return { outcome: 'not_retired' };
				const wording = await newest(trx).where('s.keyword', '=', keyword).executeTakeFirst();
				if (!wording) return { outcome: 'no_wording' };
				return { outcome: 'in_use_again', retiredAt: null };
			}),
	};
}
