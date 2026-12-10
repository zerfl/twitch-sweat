import { ApiClient, type HelixUser } from '@twurple/api';
import { AppTokenAuthProvider } from '@twurple/auth';
import type { TwitchDirectory } from '../../core/import/ports.ts';

const toUser = (user: HelixUser) => ({ id: user.id, login: user.name, displayName: user.displayName });

/** Helix user lookups with the app token, so no authorized bot account is needed. */
export function createTwitchDirectory({
	clientId,
	clientSecret,
}: {
	clientId: string;
	clientSecret: string;
}): TwitchDirectory {
	const api = new ApiClient({ authProvider: new AppTokenAuthProvider(clientId, clientSecret) });
	return {
		byLogins: async (logins) => (await api.users.getUsersByNames(logins)).map(toUser),
		async byId(id) {
			const user = await api.users.getUserById(id);
			return user && toUser(user);
		},
	};
}
