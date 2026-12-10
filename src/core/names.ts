/** A name as typed in a command, without the `@` people put in front of it. */
export const bareName = (name: string) => name.trim().replace(/^@/, '');

export const noSuchUser = (name: string) => `There is no Twitch user named ${bareName(name)}.`;
