# What the old bot's log still holds

Looked at on 2026-12-11, the day the rewrite went live. Nothing from the log has been imported. The owner
deferred the decision the same day; this is what was found, so it does not have to be found again.

## The file

`log.txt` in the old bot's data directory (`/opt/twitch-sweat/data` on the production host, also in the
backup tarball taken at cutover): 781,289 lines, 2024-01-09 to 2026-12-10. It is frozen, so an import
would give the same result whenever it is run. `images.json` next to it is corrupt and useless.

## Line formats

A parser has to choose by the shape of the line, not by date; the periods overlap by a few days.

| Era | Period               | Line shape                                                                            | Uploads               |
| --- | -------------------- | ------------------------------------------------------------------------------------- | --------------------- |
| 1   | Jan 2024             | bare message, no user, no ID; images on Imgur                                         | 887                   |
| 2   | Jan to Apr 2024      | `<user> <message>`; steps Analysing / Analysed / Generated sentence / Creating image: | 4,854                 |
| 3   | Apr to Oct 2024      | `[<14-char attempt ID>] <user> <message>`; same steps                                 |                       |
| 4   | Oct 2024 to Dec 2025 | same prefix; steps Requesting structured output / Revised prompt / Creating image.    | 53,929 in eras 3 to 5 |
| 5   | Dec 2025 to Dec 2026 | adds Generating final image prompt                                                    |                       |

- Every Attempt has its own ID; a Retry gets a new one.
- Error lines (`[ERROR] Attempt N failed, retrying...: <reason>` / `no more retries left`) never carry a
  user or an ID. A failure line has the same timestamp as the first line of the Retry it causes.
- Trigger lines (`onResub dunkorslam <login> [<display name>]`, also `onSub`, `onSubGift`,
  `onCommunitySub`, `onGiftPaidUpgrade`, `onPrimePaidUpgrade`, `onCommunityPayForward`,
  `onStandardPayForward`) come just before the first Attempt. The display name was added in Oct 2024.
- For a person with a Meaning, the meaning text sits between the user and the message.
- Prompts span several lines; the continuation lines have no timestamp.
- In era 3 two prompts are logged per image: the one sent (`Creating image: ...`) and the image model's
  rewrite (`Revised prompt ...`). From era 4 on `Revised prompt` is the one sent.
- Era 2 has no ID, so the only firm anchor is `Image uploaded:`; read backwards from it through that
  user's lines. Eras 3 to 5 can be read in either direction.

## What lines up with the imported Sweatlings

A read-only prototype (`old-bot-log-probe.py`, eras 3 to 5 only) matched logged uploads to imported
`generations` rows by image ID:

- 53,989 of 58,979 imported Sweatlings matched, each with its full prompt, style template and timings
  (median 20 s text, 22 s image, 2 s upload); 2,178 with a Theme.
- 49,763 of them can be given the real Trigger kind instead of the old `subscribing` / `gifting`.
- 2,866 needed more than one Attempt. 5,825 of 6,231 error lines could be tied to an Attempt; 406 could not.
- 130 Generations failed for good; 111 could be tied to a person, 27 of whom never got a Sweatling later.
- 476 Triggers skipped for an Opt-out, 270 for a Banned Gifter.
- The 4,990 unmatched Sweatlings are era 2 (not attempted) and images from other sources.

Not in the log at all: who gifted to whom (gift lines name only the recipient), the size of a mass gift,
tokens, model names per Attempt, clean stops (so uptime could only be estimated).

## What it says about the bot as it is

- Styles do not drive safety rejections: in 2026, 63 of 20,679 Attempts that reached the image model were
  rejected (0.3 %), spread evenly, no style above 0.8 %.
- Names do: 39 people account for a third of all safety rejections. This is what Retries without the
  Subject Name in the prompt are for.
- Of the linked failures, 4,022 are "no credits remaining" from OpenAI outages; they would dominate any
  historical retry rate.

## Trigger kinds: built (#19)

`src/scripts/import-trigger-kinds.ts` relabels imported Sweatlings from the log (eras 3 to 5). What made it
safe to do:

- The kind stored with each image on Cloudflare (`subscribing`, `gifting`, `manual`) is a second record,
  independent of the log. Across 53,420 Sweatlings for which the log names one event, it contradicts the
  log once.
- Logged and stored upload times never differ by more than five minutes.
- A Trigger is not always followed by its first Attempt at once: the old bot queued Attempts behind its
  rate limit, so after a mass gift the gap is minutes. Pairing is therefore by order per person (a Trigger
  waits up to 30 minutes for that person's next first Attempt), not by a time window. A time window of two
  seconds finds 49,763; pairing by order finds 53,419.
- Left alone on the real data: 4,990 not in eras 3 to 5, 174 without a Trigger line though not stored as
  manual, 151 where the log does not single out one Trigger, 102 where the name differs (the image was
  stored under another spelling than the log's login), 1 contradiction.

## Trigger kinds for era 2: measured, not built (#20)

A read-only pass over era 2 (lines tied together by login instead of an Attempt ID), on 2026-12-11 after
#19 had run:

- 4,850 uploads logged, 4,779 of them to Cloudflare. For 4,674 the log names one event and the kind
  stored with the image agrees; there is no contradiction at all. That would leave about 720 imported
  Sweatlings with an old kind.
- Left over: 123 images not among the imported Sweatlings, 22 without a Trigger line though stored as
  `subscribing` or `gifting`, 17 unclear, 4 with another name. 22 uploads happened while two or more
  Attempts of the same person were open.
- The upload time check of #19 cannot be used as it is: in era 2 the stored time is the logged time plus
  exactly one hour (3,449 Sweatlings, January to March) or two (1,274, April), to within a second. That is
  the Berlin offset, so one of the two clocks was local time then; from era 3 on they agree. The check for
  era 2 has to be "exactly one or two hours apart", which is as strict as the five minutes of #19. Which
  side is right is not known: if it is the log, `created_at` of these Sweatlings is one or two hours late.

## Decision, as of 2026-12-11

- Statistics stay a clean cut: no reconstructed Attempts, failures or timings go into the tables that
  `/stats` reads. Retries, speed and tokens count only what the new bot recorded.
- Real Trigger kinds for old Sweatlings: decided and built, see above.
- Prompts for old Sweatlings are wanted in principle, not decided. If prompts are
  imported they must not become `attempts` rows: such a row would carry no tokens or model and would be
  counted by the Attempt statistics. They need a place of their own.
- Whether prompts are served to clients at all is undecided.
