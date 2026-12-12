# Sweatling Bot

A bot that rewards Twitch subscription activity in one channel with an AI-generated avatar image, announced in chat, Discord and to connected clients.

## Language

### People

**Broadcaster**:
The single Twitch channel owner this instance serves.
_Avoid_: Streamer, channel

**Recipient**:
The person a Sweatling is made for.
_Avoid_: Target, user

**Gifter**:
The person who paid for a gifted subscription; anonymous when Twitch hides who they are.

**Banned Gifter**:
A Gifter whose gifts never trigger a Generation, for themselves or for the people they gift to.

**Bot Admin**:
A person allowed to run privileged commands. The Broadcaster is always one and cannot stop being one; any Bot Admin can make someone else a Bot Admin, effective immediately, but only the Broadcaster or the Operator can take that away.
_Avoid_: Mod, moderator

**Operator**:
The one person who runs the instance. They reach the bot privately over Discord, where they can post to the Discord channels, issue Manual Generations, add or remove Bot Admins, and retire Styles or bring them back.
_Avoid_: Discord admin, owner

**Opt-out**:
A person's standing choice never to be the Recipient of a Sweatling.
_Avoid_: Ignore list, ignored user

### Generating

**Sweatling**:
The finished avatar image made for a Recipient.
_Avoid_: Image, picture, generation

**Trigger**:
The occurrence that asks for a Sweatling: a subscription event, or a Manual Generation.
_Avoid_: Event

**Manual Generation**:
A Trigger issued by a Bot Admin or the Operator for a name they type, which need not belong to a real Twitch account.
_Avoid_: Custom generation

**Generation**:
One Trigger's whole effort to produce a Sweatling, from start to success or final failure.
_Avoid_: Job, request

**Attempt**:
One full run of the pipeline within a Generation.

**Retry**:
Any Attempt after the first. It still interprets the Subject Name, but the name is never written into the image prompt, so a name the image model objects to cannot fail the Generation twice.
_Avoid_: Regeneration

**Subject Name**:
The name a Sweatling is about: the Recipient's display name, or the typed name of a Manual Generation.
_Avoid_: Username, target

**Meaning**:
A Bot Admin's explanation of what a name really stands for, used in place of guessing.

**Theme**:
An optional motif the Broadcaster's Sweatlings currently share.

**Style**:
The art style of a Sweatling, picked at random unless a Manual Generation names one.
_Avoid_: Template

**Retired Style**:
A Style that no new Generation is given, by random pick or by name. Sweatlings already made in it keep it, and it can be brought back.
_Avoid_: Disabled, removed, deprecated

**Revision**:
One wording of a Style. A Style's wording is never changed in place: a new wording is a new Revision, and every Generation keeps the Revision it was made with.
_Avoid_: Version, edit

### Telling people

**Announcement**:
The message that tells one place (Twitch chat, a Discord channel, or connected clients) about a finished Generation.

**Vote**:
A Discord account's thumbs up or thumbs down on a Sweatling, cast where the Sweatling was announced on Discord and withdrawn by taking it back. One account may hold both at once. A Vote is about the Sweatling, not the channel it was cast in, and the voter is not tied to any Twitch person. The bot's own thumbs are never Votes.
_Avoid_: Reaction, rating, like

**Mute**:
The state in which Announcements of subscription-triggered Generations are withheld from Twitch chat. Replies to commands, including the outcome of a Manual Generation, are never withheld.
