import { z } from 'zod';

const text = z.string().trim().min(1);
const int = (min: number) => z.coerce.number().int().min(min);
const list = text.transform((value) =>
	value
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean),
);

const schema = z.object({
	TWITCH_CLIENT_ID: text,
	TWITCH_CLIENT_SECRET: text,
	// Only seed the token table on first start.
	TWITCH_ACCESS_TOKEN: text,
	TWITCH_REFRESH_TOKEN: text,
	TWITCH_BROADCASTER_ID: text.regex(/^\d+$/, 'must be a numeric Twitch user ID'),
	// false runs everything except the Twitch connection.
	TWITCH_ENABLED: z
		.enum(['true', 'false'])
		.default('true')
		.transform((value) => value === 'true'),

	OPENAI_API_KEY: text,
	OPENAI_MODEL: text,
	OPENAI_IMAGE_MODEL: text.default('gpt-image-2'),
	OPENAI_IMAGES_PER_MINUTE: int(1),
	MAX_RETRIES: int(1).default(3),

	DISCORD_BOT_TOKEN: text,
	DISCORD_CHANNELS: list,
	DISCORD_ADMIN_USER_ID: text,
	// false runs everything except the Discord connection.
	DISCORD_ENABLED: z
		.enum(['true', 'false'])
		.default('true')
		.transform((value) => value === 'true'),

	CLOUDFLARE_ACCOUNT_ID: text,
	CLOUDFLARE_API_TOKEN: text,
	CLOUDFLARE_IMAGES_URL: z.url(),
	CLOUDFLARE_AI_GATEWAY: z.url().optional(),

	DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
	HTTP_PORT: int(0).max(65535).default(3000),
	LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
});

export type Config = z.infer<typeof schema>;

export class ConfigError extends Error {}

/** Validates the environment. Throws a ConfigError naming every missing or malformed key. */
export function loadConfig(env: Record<string, string | undefined>): Config {
	// A key left empty in .env is the same as a key left out.
	const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim()));
	const result = schema.safeParse(present);
	if (result.success) return result.data;

	const problems = result.error.issues.map((issue) => {
		const key = issue.path.join('.');
		return `  ${key}: ${key in present ? issue.message : 'missing'}`;
	});
	throw new ConfigError(`Invalid configuration:\n${problems.join('\n')}`);
}
