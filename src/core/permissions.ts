import type { TwitchUser } from './twitch.ts';

/** Who may run a command. Add a level here and a case in `allows`. */
export type Permission = 'anyone' | 'bot_admin';

export interface Permissions {
	allows(permission: Permission, user: TwitchUser): Promise<boolean>;
}

export function createPermissions({ broadcasterId }: { broadcasterId: string }): Permissions {
	// Only the Broadcaster for now.
	const isBotAdmin = async (user: TwitchUser) => user.id === broadcasterId;

	return {
		async allows(permission, user) {
			switch (permission) {
				case 'anyone':
					return true;
				case 'bot_admin':
					return isBotAdmin(user);
			}
		},
	};
}
