import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { createLogReader, importTriggerKinds, type LoggedUpload } from '../src/core/import/log-trigger-kinds.ts';
import { createDatabase } from '../src/db/database.ts';
import { bootApp, type TestApp } from './harness/boot.ts';
import { createMigratedDatabase } from './harness/postgres.ts';

const at = (time: string) => `[2025-03-04T${time}Z]`;
const uploadedAt = (time: string) => new Date(`2025-03-04T${time}Z`);

/** Reads log text as the script does. */
function read(log: string): LoggedUpload[] {
	const reader = createLogReader('dunkorslam');
	for (const line of log.trim().split('\n')) reader.line(line);
	return reader.uploads();
}

let nextSeq = 0;
/** A Sweatling as the first import stored it: kind and upload time from the image's metadata. */
async function imported(
	app: Pick<TestApp, 'db'>,
	imageId: string,
	subjectName: string,
	kind: string,
	time: string,
	source: 'import' | 'twitch' = 'import',
) {
	const row = await app.db
		.insertInto('generations')
		.values({
			trigger_kind: kind,
			source,
			subject_name: subjectName,
			status: 'succeeded',
			image_id: imageId,
			delivery_seq: nextSeq--,
			created_at: uploadedAt(time),
			completed_at: uploadedAt(time),
		})
		.returning('id')
		.executeTakeFirstOrThrow();
	return row.id;
}

const kindOf = async (app: TestApp, id: number) =>
	((await (await app.get(`/sweatlings/${id}`)).json()) as any).triggerKind;

// The three formats whose lines carry an Attempt ID, as the old bot wrote them.
const THREE_CALL_FORMAT = `
${at('10:00:00.100')} onResub dunkorslam alpha
${at('10:00:00.101')} [AAAAAAAAAAAAA1] alpha Analysing text: alpha / Alpha
${at('10:00:02.000')} [AAAAAAAAAAAAA1] alpha Analysed text: "Alpha" suggests a leader.
${at('10:00:04.000')} [AAAAAAAAAAAAA1] alpha Using template: pixel art
${at('10:00:05.000')} [AAAAAAAAAAAAA1] alpha Generated sentence: Sweatling leads the pack.
${at('10:00:05.001')} [AAAAAAAAAAAAA1] alpha Creating image: pixel art of a cute BLUE avatar
leading a pack of wolves
[2025-03-04T10:00:05.500Z] with a line that only looks like a log line
${at('10:00:20.000')} [AAAAAAAAAAAAA1] alpha Uploading image
${at('10:00:20.500')} [AAAAAAAAAAAAA1] alpha Revised prompt A pixel art avatar leading wolves.
${at('10:00:22.000')} [AAAAAAAAAAAAA1] alpha Image uploaded: https://i.curvyspiderwife.com/img-alpha.png
${at('10:00:22.300')} Sending subscribing image
`;
const STRUCTURED_FORMAT = `
${at('11:00:00.100')} onSubGift dunkorslam bravo Bravo
${at('11:00:00.100')} [BBBBBBBBBBBBB1] bravo Using template: watercolor
${at('11:00:00.100')} [BBBBBBBBBBBBB1] bravo Requesting structured output (Theme: None)
${at('11:00:20.000')} [BBBBBBBBBBBBB1] bravo Revised prompt watercolor of a cute BLUE avatar
${at('11:00:20.000')} [BBBBBBBBBBBBB1] bravo Creating image.
${at('11:00:40.000')} [BBBBBBBBBBBBB1] bravo Uploading image
${at('11:00:42.000')} [BBBBBBBBBBBBB1] bravo Image uploaded: https://i.curvyspiderwife.com/img-bravo.png
${at('11:00:42.300')} Sending subscribing image
`;
const FINAL_PROMPT_FORMAT = `
${at('12:00:00.100')} onCommunitySub dunkorslam charlie Charlie
${at('12:00:00.101')} [CCCCCCCCCCCCC1] charlie Requesting structured output (Theme: None)
${at('12:00:00.101')} [CCCCCCCCCCCCC1] charlie Using template: sketch art
${at('12:00:20.000')} [CCCCCCCCCCCCC1] charlie Generating final image prompt.
${at('12:00:25.000')} [CCCCCCCCCCCCC1] charlie Revised prompt sketch art of a cute BLUE avatar
${at('12:00:25.000')} [CCCCCCCCCCCCC1] charlie Creating image.
${at('12:00:45.000')} [CCCCCCCCCCCCC1] charlie Uploading image
${at('12:00:47.000')} [CCCCCCCCCCCCC1] charlie Image uploaded: https://i.curvyspiderwife.com/img-charlie.png
${at('12:00:47.300')} Sending gifting image
`;

/** One Attempt that uploads, in the newest format. */
const attempt = (id: string, login: string, start: string, end: string, imageId: string) => `
${at(start)} [${id}] ${login} Using template: sketch art
${at(start)} [${id}] ${login} Requesting structured output (Theme: None)
${at(end)} [${id}] ${login} Image uploaded: https://i.curvyspiderwife.com/${imageId}.png`;

test('imported Sweatlings get the Trigger kind the log names, in each of its formats', async () => {
	const app = await bootApp();
	const resub = await imported(app, 'img-alpha', 'Alpha', 'subscribing', '10:00:21');
	const gift = await imported(app, 'img-bravo', 'bravo', 'subscribing', '11:00:41');
	const massGift = await imported(app, 'img-charlie', 'charlie', 'gifting', '12:00:46');

	const summary = await importTriggerKinds(app.db, read(THREE_CALL_FORMAT + STRUCTURED_FORMAT + FINAL_PROMPT_FORMAT), {
		dryRun: false,
	});

	expect(await kindOf(app, resub)).toBe('resub');
	expect(await kindOf(app, gift)).toBe('sub_gift');
	expect(await kindOf(app, massGift)).toBe('community_sub_gift');
	expect(summary.changed).toEqual({ resub: 1, sub_gift: 1, community_sub_gift: 1 });
});

test('every event of the old bot maps to the kind the new bot gives that notice', () => {
	const events = ['onSub', 'onGiftPaidUpgrade', 'onPrimePaidUpgrade', 'onCommunityPayForward', 'onStandardPayForward'];
	const log = events
		.map(
			(event, i) =>
				`${at(`13:0${i}:00.000`)} ${event} dunkorslam user${i}` +
				attempt(`DDDDDDDDDDDDD${i}`, `user${i}`, `13:0${i}:00.001`, `13:0${i}:30.000`, `img-${i}`),
		)
		.join('\n');

	expect(read(log).map((upload) => upload.origin)).toEqual([
		{ kind: 'sub' },
		{ kind: 'gift_paid_upgrade' },
		{ kind: 'prime_paid_upgrade' },
		{ kind: 'pay_it_forward' },
		{ kind: 'pay_it_forward' },
	]);
});

test('a Sweatling that needed Retries gets the kind of the Trigger before its first Attempt', async () => {
	const app = await bootApp();
	const id = await imported(app, 'img-delta', 'delta', 'subscribing', '14:01:30');
	const log = `
${at('14:00:00.000')} onResub dunkorslam delta Delta
${at('14:00:00.001')} [EEEEEEEEEEEEE1] delta Using template: sketch art
${at('14:00:25.000')} [EEEEEEEEEEEEE1] delta Creating image.
${at('14:00:50.000')} [ERROR] Attempt 1 failed, retrying...: 400 Your request was rejected by the safety system.
${at('14:00:50.000')} [EEEEEEEEEEEEE2] delta Using template: sketch art
${at('14:01:10.000')} [ERROR] Attempt 2 failed, retrying...: 400 Your request was rejected by the safety system.
${at('14:01:10.000')} [EEEEEEEEEEEEE3] delta Using template: watercolor
${at('14:01:30.000')} [EEEEEEEEEEEEE3] delta Image uploaded: https://i.curvyspiderwife.com/img-delta.png`;

	await importTriggerKinds(app.db, read(log), { dryRun: false });

	expect(await kindOf(app, id)).toBe('resub');
});

test('Triggers that waited behind the rate limit, interleaved with other people, are still told apart', async () => {
	const app = await bootApp();
	const gifter = await imported(app, 'img-gifter', 'generous', 'gifting', '15:00:30');
	const first = await imported(app, 'img-r1', 'lucky_one', 'subscribing', '15:03:30');
	const second = await imported(app, 'img-r2', 'lucky_two', 'subscribing', '15:04:30');
	const log =
		`
${at('15:00:00.000')} onCommunitySub dunkorslam generous Generous
${at('15:00:00.100')} onSubGift dunkorslam lucky_one Lucky_One
${at('15:00:00.200')} onSubGift dunkorslam lucky_two Lucky_Two` +
		attempt('FFFFFFFFFFFFF1', 'generous', '15:00:00.300', '15:00:30.000', 'img-gifter') +
		attempt('FFFFFFFFFFFFF3', 'lucky_two', '15:04:00.000', '15:04:30.000', 'img-r2') +
		attempt('FFFFFFFFFFFFF2', 'lucky_one', '15:03:00.000', '15:03:30.000', 'img-r1');

	await importTriggerKinds(app.db, read(log), { dryRun: false });

	expect(await kindOf(app, gifter)).toBe('community_sub_gift');
	expect(await kindOf(app, first)).toBe('sub_gift');
	expect(await kindOf(app, second)).toBe('sub_gift');
});

test('quirks of the log: the Trigger line written just after the first line, a Meaning between name and message', async () => {
	const app = await bootApp();
	const late = await imported(app, 'img-late', 'echo', 'subscribing', '16:00:30');
	const meaning = await imported(app, 'img-meaning', 'myndzi', 'subscribing', '16:10:30');
	const log = `
${at('16:00:00.010')} [GGGGGGGGGGGGG1] echo Using template: sketch art
${at('16:00:00.040')} onResub dunkorslam echo Echo
${at('16:00:30.000')} [GGGGGGGGGGGGG1] echo Image uploaded: https://i.curvyspiderwife.com/img-late.png
${at('16:10:00.000')} onSub dunkorslam myndzi myndzi
${at('16:10:00.001')} [GGGGGGGGGGGGG2] myndzi mind's eye Using template: sketch art
${at('16:10:30.000')} [GGGGGGGGGGGGG2] myndzi mind's eye Image uploaded: https://i.curvyspiderwife.com/img-meaning.png`;

	await importTriggerKinds(app.db, read(log), { dryRun: false });

	expect(await kindOf(app, late)).toBe('resub');
	expect(await kindOf(app, meaning)).toBe('sub');
});

test('a Manual Generation has no Trigger line and stays manual', async () => {
	const app = await bootApp();
	const id = await imported(app, 'img-manual', 'Großmeister', 'manual', '17:00:30');
	const log = attempt('HHHHHHHHHHHHH1', 'Großmeister', '17:00:00.000', '17:00:30.000', 'img-manual');

	const summary = await importTriggerKinds(app.db, read(log), { dryRun: false });

	expect(await kindOf(app, id)).toBe('manual');
	expect(summary).toMatchObject({ manualConfirmed: 1, changed: {} });
});

test('whatever does not fully agree is left as it was and counted by reason', async () => {
	const app = await bootApp();
	const ids = {
		notInLog: await imported(app, 'img-old', 'early_bird', 'subscribing', '09:00:00'),
		kindsDisagree: await imported(app, 'img-k', 'kilo', 'manual', '18:00:30'),
		familyDisagrees: await imported(app, 'img-f', 'foxtrot', 'gifting', '18:10:30'),
		nameDiffers: await imported(app, 'img-n', 'somebody_else', 'subscribing', '18:20:30'),
		timeDiffers: await imported(app, 'img-t', 'tango', 'subscribing', '19:30:30'),
		noTriggerLine: await imported(app, 'img-x', 'xray', 'subscribing', '18:40:30'),
		twoKinds: await imported(app, 'img-2', 'zulu', 'subscribing', '18:50:30'),
		otherChannel: await imported(app, 'img-o', 'oscar', 'subscribing', '19:00:30'),
		afterRestart: await imported(app, 'img-r', 'romeo', 'subscribing', '19:10:30'),
		retryUnclear: await imported(app, 'img-u', 'uniform', 'subscribing', '19:21:00'),
	};
	const log =
		`${at('18:00:00.000')} onResub dunkorslam kilo Kilo` +
		attempt('IIIIIIIIIIIII1', 'kilo', '18:00:00.001', '18:00:30.000', 'img-k') +
		`\n${at('18:10:00.000')} onResub dunkorslam foxtrot Foxtrot` +
		attempt('IIIIIIIIIIIII2', 'foxtrot', '18:10:00.001', '18:10:30.000', 'img-f') +
		`\n${at('18:20:00.000')} onResub dunkorslam november November` +
		attempt('IIIIIIIIIIIII3', 'november', '18:20:00.001', '18:20:30.000', 'img-n') +
		`\n${at('18:30:00.000')} onResub dunkorslam tango Tango` +
		attempt('IIIIIIIIIIIII4', 'tango', '18:30:00.001', '18:30:30.000', 'img-t') +
		attempt('IIIIIIIIIIIII5', 'xray', '18:40:00.001', '18:40:30.000', 'img-x') +
		`\n${at('18:49:00.000')} onSubGift dunkorslam zulu Zulu\n${at('18:50:00.000')} onResub dunkorslam zulu Zulu` +
		attempt('IIIIIIIIIIIII6', 'zulu', '18:50:00.001', '18:50:30.000', 'img-2') +
		`\n${at('19:00:00.000')} onResub partyhorst oscar Oscar` +
		attempt('IIIIIIIIIIIII7', 'oscar', '19:00:00.001', '19:00:30.000', 'img-o') +
		`\n${at('19:09:00.000')} onResub dunkorslam romeo Romeo\n${at('19:09:30.000')} Using token file: /usr/src/app/data/tokens.json` +
		attempt('IIIIIIIIIIIII8', 'romeo', '19:10:00.001', '19:10:30.000', 'img-r') +
		// Two unfinished Attempts of one person when a Retry starts: which one it continues cannot be told.
		`\n${at('19:20:00.000')} onResub dunkorslam uniform Uniform
${at('19:20:00.001')} [IIIIIIIIIIIII9] uniform Using template: sketch art
${at('19:20:10.000')} [IIIIIIIIIIIIIA] uniform Using template: sketch art
${at('19:20:30.000')} [ERROR] Attempt 1 failed, retrying...: 400 rejected
${at('19:20:30.000')} [IIIIIIIIIIIIIB] uniform Using template: sketch art
${at('19:21:00.000')} [IIIIIIIIIIIIIB] uniform Image uploaded: https://i.curvyspiderwife.com/img-u.png`;

	const summary = await importTriggerKinds(app.db, read(log), { dryRun: false });

	expect(summary.changed).toEqual({});
	expect(summary.left).toEqual({
		notInLog: 1,
		unclearInLog: 2,
		noTriggerLine: 3,
		kindsDisagree: 2,
		nameDiffers: 1,
		timeDiffers: 1,
	});
	const kinds = await app.db.selectFrom('generations').select(['id', 'trigger_kind']).execute();
	expect(new Map(kinds.map((row) => [row.id, row.trigger_kind]))).toEqual(
		new Map([
			[ids.notInLog, 'subscribing'],
			[ids.kindsDisagree, 'manual'],
			[ids.familyDisagrees, 'gifting'],
			[ids.nameDiffers, 'subscribing'],
			[ids.timeDiffers, 'subscribing'],
			[ids.noTriggerLine, 'subscribing'],
			[ids.twoKinds, 'subscribing'],
			[ids.otherChannel, 'subscribing'],
			[ids.afterRestart, 'subscribing'],
			[ids.retryUnclear, 'subscribing'],
		]),
	);
});

test('a dry run changes nothing, a second run changes nothing more, and Sweatlings the new bot made are never touched', async () => {
	const app = await bootApp();
	const old = await imported(app, 'img-bravo', 'bravo', 'subscribing', '11:00:41');
	// Cannot happen, since image IDs are unique per upload; here to show the import only looks at imported rows.
	const own = await imported(app, 'img-charlie', 'charlie', 'gifting', '12:00:46', 'twitch');
	const uploads = read(STRUCTURED_FORMAT + FINAL_PROMPT_FORMAT);

	const dry = await importTriggerKinds(app.db, uploads, { dryRun: true });
	expect(dry).toMatchObject({ dryRun: true, imported: 1, changed: { sub_gift: 1 } });
	expect(await kindOf(app, old)).toBe('subscribing');

	await importTriggerKinds(app.db, uploads, { dryRun: false });
	const again = await importTriggerKinds(app.db, uploads, { dryRun: false });

	expect(again).toMatchObject({ changed: {}, alreadyChanged: 1 });
	expect(await kindOf(app, old)).toBe('sub_gift');
	expect(await kindOf(app, own)).toBe('gifting');
});

test('the script reads a log file and reports what it did', async () => {
	const databaseUrl = await createMigratedDatabase();
	const db = createDatabase(databaseUrl);
	const id = await imported({ db }, 'img-bravo', 'bravo', 'subscribing', '11:00:41');
	const logFile = join(await mkdtemp(join(tmpdir(), 'old-log-')), 'log.txt');
	await writeFile(logFile, STRUCTURED_FORMAT);
	const script = fileURLToPath(new URL('../src/scripts/import-trigger-kinds.ts', import.meta.url));
	const run = (...args: string[]) =>
		promisify(execFile)(process.execPath, [script, logFile, '--broadcaster', 'DunkOrSlam', ...args], {
			env: { PATH: process.env.PATH ?? '', DATABASE_URL: databaseUrl },
		});

	try {
		const dry = await run('--dry-run');
		expect(dry.stdout).toContain('Dry run: nothing was written.');
		expect(dry.stdout).toContain('would be given their real Trigger kind: 1');
		expect(
			(await db.selectFrom('generations').select('trigger_kind').where('id', '=', id).executeTakeFirstOrThrow())
				.trigger_kind,
		).toBe('subscribing');

		const real = await run();
		expect(real.stdout).toContain('sub_gift: 1');
		expect(
			(await db.selectFrom('generations').select('trigger_kind').where('id', '=', id).executeTakeFirstOrThrow())
				.trigger_kind,
		).toBe('sub_gift');
	} finally {
		await db.destroy();
	}
});
