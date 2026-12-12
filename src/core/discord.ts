import type { Logger } from 'pino';
import type { Announcements } from './announcements.ts';
import { adminChangeReply, type BotAdmins } from './bot-admins.ts';
import type { CommandInvocations } from './command-invocations.ts';
import type { FinishedGeneration, GenerationListener, GenerationService } from './generation/service.ts';
import { thankedFor } from './generation/subscription.ts';
import type { Discord } from './ports.ts';
import { styleChangeReply, stylesInUseReply, type Styles } from './styles.ts';
import { VOTE_EMOJI } from './votes.ts';

/** A private message to the bot, as plain data. The Discord adapter builds these; tests build them by hand. */
export interface DiscordDm {
	/** Discord user ID of the sender. */
	authorId: string;
	text: string;
}

export interface DiscordInterfaceDeps {
	discord: Discord;
	channelIds: string[];
	operatorId: string;
	generations: GenerationService;
	botAdmins: BotAdmins;
	styles: Styles;
	announcements: Announcements;
	commandInvocations: CommandInvocations;
	logger: Logger;
}

/** Everything the bot does on Discord: Announcements in the channels and the Operator's private commands. */
export interface DiscordInterface {
	handleDm(dm: DiscordDm): Promise<void>;
	/** Posts a succeeded Generation to the channels and tells the Operator how their own ones ended. */
	announce: GenerationListener;
}

const unable = (name: string) => `Unable to generate image for ${name}`;

const optedOut = (name: string) => `${name} has opted out of Sweatlings.`;

function announcement({ trigger, subjectName }: FinishedGeneration, imageUrl: string): string {
	if (trigger.kind === 'manual' && trigger.source === 'twitch' && trigger.requester) {
		return `@${trigger.requester.login} requested generation for \`${subjectName}\`. Here's the sweatling: ${imageUrl}`;
	}
	if (trigger.kind === 'manual') {
		// Operator-issued ones make up for missed subs, so they read like one.
		return `Thank you \`${subjectName}\` for subscribing. Here's your sweatling: ${imageUrl}`;
	}
	const name = trigger.recipient?.login ?? subjectName;
	return `Thank you \`${name}\` for ${thankedFor(trigger)}. Here's your sweatling: ${imageUrl}`;
}

export function createDiscordInterface({
	discord,
	channelIds,
	operatorId,
	generations,
	botAdmins,
	styles,
	announcements,
	commandInvocations,
	logger,
}: DiscordInterfaceDeps): DiscordInterface {
	const tellOperator = (text: string) =>
		discord.dm(operatorId, text).catch((err) => logger.error({ err }, 'discord reply to the Operator not sent'));

	const changeStyle = (name: string, apply: Styles['retire']) => async (args: string) => {
		const keyword = args.split(/\s+/)[0];
		if (!keyword) return tellOperator(`Usage: ${name} <style>`);
		await tellOperator(styleChangeReply(await apply(keyword), keyword));
	};

	const commands: Record<string, (args: string) => Promise<unknown>> = {
		'!airetirestyle': changeStyle('!airetirestyle', styles.retire),
		'!aiunretirestyle': changeStyle('!aiunretirestyle', styles.unretire),
		'!aistyles': async () => tellOperator(stylesInUseReply(await styles.keywordsInUse())),
		async '!announce'(text) {
			if (!text) return tellOperator('Please provide an announcement.');
			await tellOperator(`Announcing: ${text}`);
			await postToChannels(text);
		},
		// Replies for the ones that start come from `announce`, each as it finishes.
		async '!generateimage'(args) {
			const names = args.split(/\s+/).filter(Boolean);
			if (names.length === 0) return tellOperator('Usage: !generateimage <name> [name…]');
			// Submitting only records and queues, so the Generations still run side by side.
			for (const name of names) {
				try {
					const submission = await generations.submit({
						kind: 'manual',
						source: 'discord',
						name,
						style: null,
						requester: null,
					});
					if (submission.status === 'skipped') await tellOperator(optedOut(name));
				} catch (err) {
					logger.error({ err, name }, 'manual generation not started');
					await tellOperator(unable(name));
				}
			}
		},
		async '!addadmin'(args) {
			const name = args.split(/\s+/)[0];
			if (!name) return tellOperator('Usage: !addadmin <name>');
			const reply = adminChangeReply(await botAdmins.add({ kind: 'operator' }, name), name);
			if (reply) await tellOperator(reply);
		},
		async '!deladmin'(args) {
			const name = args.split(/\s+/)[0];
			if (!name) return tellOperator('Usage: !deladmin <name>');
			const reply = adminChangeReply(await botAdmins.remove({ kind: 'operator' }, name), name);
			if (reply) await tellOperator(reply);
		},
	};

	// Side by side: a slow or unreachable channel must not keep the others waiting.
	const postToChannels = async (
		text: string,
		told?: (channelId: string, posted?: { messageId: string | null }) => Promise<void>,
	) => {
		await Promise.all(
			channelIds.map(async (channelId) => {
				const posted = await discord.post(channelId, text).catch((err) => {
					logger.error({ err, channelId }, 'discord channel message not sent');
					return undefined;
				});
				await told?.(channelId, posted);
			}),
		);
	};

	/** The bot's own thumbs, so both stay there to click. The Sweatling is announced either way. */
	const offerVote = async (channelId: string, messageId: string) => {
		for (const emoji of [VOTE_EMOJI.up, VOTE_EMOJI.down]) {
			await discord
				.react(channelId, messageId, emoji)
				.catch((err) => logger.warn({ err, channelId, messageId, emoji }, 'discord thumb not placed'));
		}
	};

	return {
		async handleDm({ authorId, text }) {
			const [, name = '', args = ''] = /^(\S*)\s*([\s\S]*)$/.exec(text.trim()) ?? [];
			const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
			if (command) {
				await commandInvocations.record({
					command: name.slice(1),
					source: 'discord',
					callerUserId: null,
					callerLogin: null,
					callerDiscordId: authorId,
					permitted: authorId === operatorId,
				});
			}
			if (authorId !== operatorId) {
				await discord
					.dm(authorId, `This communication channel is not monitored. Please contact <@${operatorId}> directly.`)
					.catch((err) => logger.error({ err, authorId }, 'discord reply not sent'));
				return;
			}
			if (!command) {
				await tellOperator('Unknown command.');
				return;
			}
			await command(args);
		},
		async announce(generation) {
			const { trigger, subjectName, result } = generation;
			if (result.status === 'succeeded') {
				await postToChannels(announcement(generation, result.imageUrl), async (channelId, posted) => {
					const messageId = posted?.messageId ?? null;
					// Recorded first: a Vote is traced to its Sweatling through this row.
					await announcements.record(generation, 'discord', posted ? 'sent' : 'failed', { channelId, messageId });
					if (messageId) await offerVote(channelId, messageId);
				});
			}
			if (trigger.kind === 'manual' && trigger.source === 'discord') {
				if (result.status === 'succeeded') {
					await tellOperator(`Here's the sweatling for \`${subjectName}\`: ${result.imageUrl}`);
				} else {
					await tellOperator(result.status === 'skipped' ? optedOut(subjectName) : unable(subjectName));
				}
			}
		},
	};
}
