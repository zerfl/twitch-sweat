import re, sys, collections, statistics
from datetime import datetime
db_ids = set(l.strip() for l in open(sys.argv[1]) if l.strip())
TS = re.compile(r'^\[(\d{4}-\d\d-\d\dT[\d:.]+Z)\] (.*)$')
ATT = re.compile(r'^\[([A-Za-z0-9_-]{14})\] (\S+) (.*)$')
EVT = re.compile(r'^(on[A-Z]\w+) dunkorslam (\S+)')
ERR = re.compile(r'^\[ERROR\] Attempt (\d+) failed, (retrying\.\.\.|no more retries left): (.*)$')
def t(s): return datetime.strptime(s, '%Y-%m-%dT%H:%M:%S.%fZ').timestamp()
att = {}           # id -> dict
order = []
last = None        # last attempt dict that got a prompt line (for continuation lines)
events = []        # (ts, kind, login)
errors = []        # (ts, n, final, reason)
c = collections.Counter()
for raw in open('/opt/twitch-sweat/data/log.txt', encoding='utf-8', errors='replace'):
    line = raw.rstrip('\n')
    m = TS.match(line)
    if not m:
        if last is not None: last['prompt'] += '\n' + line
        continue
    ts, rest = t(m.group(1)), m.group(2)
    last = None
    a = ATT.match(rest)
    if a and a.group(1) != 'ERROR':
        i, user, msg = a.groups()
        d = att.get(i)
        if d is None:
            d = att[i] = dict(id=i, user=user, start=ts, prompt='', url=None, create=None, upload=None, done=None, tmpl=None, theme=None, end=ts)
            order.append(d)
        d['end'] = ts
        # meaning text may sit between id and message for users with a Meaning; search anywhere
        if 'Using template: ' in msg: d['tmpl'] = msg.split('Using template: ', 1)[1]
        elif 'Adding theme: ' in msg: d['theme'] = msg.split('Adding theme: ', 1)[1]
        elif 'Revised prompt ' in msg: d['prompt'] = msg.split('Revised prompt ', 1)[1]; last = d
        elif 'Creating image: ' in msg: d['prompt'] = msg.split('Creating image: ', 1)[1]; d['create'] = ts; last = d
        elif 'Creating image.' in msg: d['create'] = ts
        elif 'Uploading image' in msg: d['upload'] = ts
        elif 'Image uploaded: ' in msg:
            d['url'] = msg.split('Image uploaded: ', 1)[1].strip(); d['done'] = ts
        continue
    e = EVT.match(rest)
    if e: events.append((ts, e.group(1), e.group(2).lower())); c[e.group(1)] += 1; continue
    r = ERR.match(rest)
    if r: errors.append((ts, int(r.group(1)), r.group(2).startswith('no more'), r.group(3))); continue
    if 'is ignored, not generating' in rest: c['skip_ignored'] += 1
    elif 'is banned for' in rest: c['skip_banned_gifter'] += 1
    elif rest.startswith('Using token file'): c['process_starts'] += 1
    elif 'Disconnected from Twitch' in rest: c['twitch_disconnects'] += 1
    elif rest.startswith('Connected to'): c['twitch_connects'] += 1

print('attempts with id:', len(order), '| era', datetime.utcfromtimestamp(order[0]['start']).date(), '->', datetime.utcfromtimestamp(order[-1]['start']).date())
ok = [d for d in order if d['url']]
img = lambda u: u.rsplit('/', 1)[1].rsplit('.', 1)[0]
log_ids = {img(d['url']): d for d in ok if 'curvyspiderwife' in d['url']}
print('succeeded attempts:', len(ok), '| distinct cloudflare ids:', len(log_ids))
print('imported rows in DB:', len(db_ids), '| matched to a logged attempt:', len(db_ids & log_ids.keys()), '| DB rows not in id-era log:', len(db_ids - log_ids.keys()), '| logged uploads not in DB:', len(log_ids.keys() - db_ids))
m = [log_ids[i] for i in db_ids & log_ids.keys()]
print('matched with prompt:', sum(1 for d in m if d['prompt'].strip()), '| with template:', sum(1 for d in m if d['tmpl']), '| with theme:', sum(1 for d in m if d['theme']))
pl = [len(d['prompt']) for d in m if d['prompt']]
print('prompt length median/max:', statistics.median(pl), max(pl))
def med(xs): xs=[x for x in xs if x is not None and x>=0]; return (len(xs), round(statistics.median(xs),1)) if xs else (0,None)
print('text s (start->creating):', med([d['create']-d['start'] if d['create'] else None for d in m]))
print('image s (creating->uploading):', med([d['upload']-d['create'] if d['upload'] and d['create'] else None for d in m]))
print('upload s:', med([d['done']-d['upload'] if d['upload'] else None for d in m]))

# attribute errors: the attempt that was open (no url) whose last line is the latest one <= error ts and whose user starts a new attempt at exactly the error ts (retry) or not (final)
starts_at = collections.defaultdict(list)
for d in order: starts_at[round(d['start'], 3)].append(d)
unfinished = [d for d in order if not d['url']]
by_user_unfinished = collections.defaultdict(list)
for d in unfinished: by_user_unfinished[d['user']].append(d)
err_id_era = [e for e in errors if e[0] >= order[0]['start']]
linked = ambiguous = nolink = 0
prev_of = {}   # next attempt id -> failed attempt
fail_reason = {}
import bisect
uf_sorted = sorted(unfinished, key=lambda d: d['end']); uf_ends = [d['end'] for d in uf_sorted]
for ts, n, final, reason in err_id_era:
    nxt = starts_at.get(round(ts, 3), [])
    # candidates: unfinished attempts that ended within 10 minutes before the error and are not yet claimed
    lo = bisect.bisect_left(uf_ends, ts - 600); hi = bisect.bisect_right(uf_ends, ts)
    cands = [d for d in uf_sorted[lo:hi] if d['id'] not in fail_reason]
    if not final:
        users = {d['user'] for d in nxt}
        cands = [d for d in cands if d['user'] in users]
    if len(cands) == 1 or (cands and len({d['user'] for d in cands}) == 1):
        d = cands[-1]; fail_reason[d['id']] = (n, final, reason); linked += 1
        if not final:
            for x in nxt:
                if x['user'] == d['user'] and x['id'] not in prev_of: prev_of[x['id']] = d; break
    elif cands: ambiguous += 1
    else: nolink += 1
print('error lines in id era:', len(err_id_era), '| linked to exactly one attempt/user:', linked, '| ambiguous:', ambiguous, '| no candidate:', nolink)
print('final failures (no more retries):', sum(1 for e in err_id_era if e[2]))
# chains: for matched successes, count attempts
def chain_len(d):
    n = 1
    while d['id'] in prev_of: d = prev_of[d['id']]; n += 1
    return n, d
lens = collections.Counter(); first_start = {}
for d in m:
    n, first = chain_len(d); lens[n] += 1; first_start[d['id']] = first['start']
print('attempts per matched Sweatling:', dict(sorted(lens.items())))
# trigger kind: event line for same login within 1s before the chain's first attempt
ev_by_user = collections.defaultdict(list)
for ts, k, u in events: ev_by_user[u].append((ts, k))
kinds = collections.Counter(); nok = 0
for d in m:
    s = first_start[d['id']]; best = None
    for ts, k in ev_by_user.get(d['user'].lower(), []):
        if -0.05 <= s - ts <= 2: best = k
    kinds[best] += 1
print('trigger kind recovered for matched:', dict(kinds))
print('event lines total:', {k: v for k, v in c.items()})
reasons = collections.Counter()
for n, final, r in fail_reason.values():
    r = re.sub(r'\d+', 'N', r)[:48]; reasons[r] += 1
print('top failure reasons:', reasons.most_common(8))

# --- which styles get rejected by the image model's safety system, 2026 only (current-ish models)
SAFE = ('rejected as a result', 'blocked by our content', 'rejected by the safety', 'image_generation_user_error', 'content_policy')
cut = datetime(2026, 1, 1).timestamp()
tot = collections.Counter(); rej = collections.Counter()
for d in order:
    if d['start'] < cut or not d['tmpl'] or not d['create']: continue
    tot[d['tmpl']] += 1
    f = fail_reason.get(d['id'])
    if f and any(s in f[2] for s in SAFE): rej[d['tmpl']] += 1
print('2026 attempts that reached the image model:', sum(tot.values()), '| safety rejections:', sum(rej.values()))
rows = sorted(((rej[k] / tot[k], rej[k], tot[k], k) for k in tot if tot[k] >= 200), reverse=True)
for r in rows[:8]: print('  %.1f%%  %d/%d  %s' % (r[0] * 100, r[1], r[2], r[3]))
print('  ...lowest:'); 
for r in rows[-3:]: print('  %.1f%%  %d/%d  %s' % (r[0] * 100, r[1], r[2], r[3]))
# people whose Generation failed for good and who never got a Sweatling afterwards
got = collections.defaultdict(list)
for d in ok: got[d['user'].lower()].append(d['done'])
owed = set(); finals = 0
for i, (n, final, reason) in fail_reason.items():
    if not final: continue
    finals += 1
    d = att[i]
    if not any(x > d['end'] for x in got.get(d['user'].lower(), [])): owed.add(d['user'].lower())
print('final failures linked to a person:', finals, '| people who never got one afterwards:', len(owed))
# users with most safety rejections relative to attempts (names the model dislikes)
ut = collections.Counter(); ur = collections.Counter()
for d in order:
    ut[d['user'].lower()] += 1
    f = fail_reason.get(d['id'])
    if f and any(s in f[2] for s in SAFE): ur[d['user'].lower()] += 1
print('people with 5+ safety rejections:', sum(1 for u in ur if ur[u] >= 5), '| share of all safety rejections from them: %.0f%%' % (100 * sum(v for v in ur.values() if v >= 5) / max(1, sum(ur.values()))))
