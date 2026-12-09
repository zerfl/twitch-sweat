import type { BotAdmins } from './bot-admins.ts';
import type { TwitchUser } from './twitch.ts';

/** Who may run a command. Add a level here and a case in `allows`. */
export type Permission = 'anyone' | 'bot_admin' | 'broadcaster';

export interface Permissions {
	allows(permission: Permission, user: TwitchUser): Promise<boolean>;
}

export function createPermissions({
	broadcasterId,
	botAdmins,
}: {
	broadcasterId: string;
	botAdmins: BotAdmins;
}): Permissions {
	return {
		async allows(permission, user) {
			switch (permission) {
				case 'anyone':
					return true;
				case 'bot_admin':
					return botAdmins.isBotAdmin(user.id);
				case 'broadcaster':
					return user.id === broadcasterId;
			}
		},
	};
}
