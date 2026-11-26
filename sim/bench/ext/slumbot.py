#!/usr/bin/env python3
"""Slumbot client: the app's Elite bot (sim/bench/ext/bridge.js, one long-running jsc process) plays Slumbot's public API.

  python3 sim/bench/ext/slumbot.py --run baseline --hands 5000          # real Slumbot (resumable: re-run to continue)
  python3 sim/bench/ext/slumbot.py --dry --run dry --hands 300           # offline self-test against a local fake Slumbot

Slumbot (Eric Jackson, https://slumbot.com; API sample https://slumbot.com/sample_api.py, MIT): HU NLHE, blinds 50/100,
20,000-chip stacks reset every hand. Terms from the author (github.com/ericgjackson/slumbot2019 issue 49): one session at
a time, >= 500 ms between requests, 20-30k hands in total. This client therefore:
  - runs one session, refuses to start if another client holds the run's lock file, and never runs two in parallel;
  - waits at least --gap (>= 0.5 s, enforced) between any two requests;
  - backs off exponentially (2 s doubling, max 240 s) on timeouts / network / 5xx errors;
  - sends only game actions ({"token", "incr"}) with a generic User-Agent; no login, no personal data.

Every hand is one JSON line in sim/bench/ext/out/slumbot/<run>.jsonl (appended; the count of lines already there is
where a resumed run continues). Elite's opponent model is snapshotted to <run>.snap.json every --snap-every hands and
at exit, and restored on resume, so Elite keeps its reads of Slumbot across restarts.

Information rule: the bridge gets Elite's hole cards, the board as revealed, and Slumbot's action string. Slumbot's
hole cards are passed to the bridge only at a showdown (public then). The API returns them on folds too: those are
logged (api_bot_cards, evaluator-only, for the report's variance reduction) but never sent to the bridge.
"""
import argparse, json, os, random, select, signal, ssl, subprocess, sys, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
POKER = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
OUT = os.path.join(HERE, 'out', 'slumbot')
JSC = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc'
HOST = 'https://slumbot.com/slumbot/api/'
UA = 'Mozilla/5.0 (compatible; poker-research-client)'
SB, BB, STACK = 50, 100, 20000


def log(*a):
    print(time.strftime('%Y-%m-%d %H:%M:%S'), *a, flush=True)


# ---------------------------------------------------------------- action strings (port of sample_api.py ParseAction)
def parse(action):
    st, street_to, total_to, last_bet, last_bettor, pos, i, sz = 0, BB, BB, BB - SB, 0, 1, 0, len(action)
    ends, street, contrib = False, [BB, SB], [BB, SB]
    res = lambda **kw: dict(st=st, pos=pos, street_to=street_to, total_to=total_to, last_bet=last_bet, last_bettor=last_bettor, street=list(street), contrib=list(contrib), over=pos == -1, **kw)
    while i < sz:
        if st >= 4:
            return {'error': 'Unexpected error'}
        c = action[i]; i += 1
        if c == 'k':
            if last_bet > 0:
                return {'error': 'Illegal check'}
            if ends:
                if st < 3 and i < sz:
                    if action[i] != '/':
                        return {'error': 'Missing slash'}
                    i += 1
                if st == 3: pos = -1
                else: pos = 0; st += 1; street = [0, 0]
                street_to = 0; ends = False
            else:
                pos = (pos + 1) % 2; ends = True
        elif c == 'c':
            if last_bet == 0:
                return {'error': 'Illegal call'}
            add = street_to - street[pos]; street[pos] += add; contrib[pos] += add
            if total_to == STACK:
                if i != sz:
                    for _ in range(st, 3):
                        if i == sz: return {'error': 'Missing slash (end of string)'}
                        if action[i] != '/': return {'error': 'Missing slash'}
                        i += 1
                if i != sz:
                    return {'error': 'Extra characters at end of action'}
                a_st = st; st = 3; pos = -1; last_bet = 0
                return res(allin=True, allin_street=a_st)
            if ends:
                if st < 3 and i < sz:
                    if action[i] != '/':
                        return {'error': 'Missing slash'}
                    i += 1
                if st == 3: pos = -1
                else: pos = 0; st += 1; street = [0, 0]
                street_to = 0; ends = False
            else:
                pos = (pos + 1) % 2; ends = True
            last_bet = 0; last_bettor = -1
        elif c == 'f':
            if last_bet == 0:
                return {'error': 'Illegal fold'}
            if i != sz:
                return {'error': 'Extra characters at end of action'}
            folder = pos; pos = -1
            return res(fold=True, folder=folder)
        elif c == 'b':
            j = i
            while i < sz and action[i].isdigit(): i += 1
            if i == j:
                return {'error': 'Missing bet size'}
            to = int(action[j:i]); inc = to - street_to; remaining = STACK - total_to
            mn = max(last_bet, BB) if last_bet > 0 else BB
            mn = min(mn, remaining)
            if inc < mn: return {'error': 'Bet too small'}
            if inc > remaining: return {'error': 'Bet too big'}
            contrib[pos] += to - street[pos]; street[pos] = to
            last_bet = inc; street_to = to; total_to += inc; last_bettor = pos; pos = (pos + 1) % 2; ends = True
        else:
            return {'error': 'Unexpected character in action'}
    return res()


def legal(p):
    remaining = STACK - p['total_to']
    mn = max(p['last_bet'], BB) if p['last_bet'] > 0 else BB
    mn = min(mn, remaining)
    return dict(can_check=p['last_bet'] == 0, to_call=p['street_to'] - p['street'][p['pos']], min_to=p['street_to'] + mn,
                max_to=p['street_to'] + remaining, can_raise=remaining > 0)


def board_len(st):
    return [0, 3, 4, 5][st]


# ---------------------------------------------------------------- hand evaluator (fake Slumbot only)
RANKS = '23456789TJQKA'


def _score5(cs):
    rs = sorted((RANKS.index(c[0]) for c in cs), reverse=True)
    fl = len({c[1] for c in cs}) == 1
    u = sorted(set(rs), reverse=True)
    st = None
    if len(u) == 5 and u[0] - u[4] == 4: st = u[0]
    if u == [12, 3, 2, 1, 0]: st = 3
    cnt = sorted(((rs.count(r), r) for r in set(rs)), reverse=True)
    shape = [c for c, _ in cnt]; ordr = [r for _, r in cnt]
    if st is not None and fl: return (8, st)
    if shape[0] == 4: return (7, *ordr)
    if shape[:2] == [3, 2]: return (6, *ordr)
    if fl: return (5, *rs)
    if st is not None: return (4, st)
    if shape[0] == 3: return (3, *ordr)
    if shape[:2] == [2, 2]: return (2, *ordr)
    if shape[0] == 2: return (1, *ordr)
    return (0, *rs)


def best7(cards):
    from itertools import combinations
    return max(_score5(c) for c in combinations(cards, 5))


class FakeSlumbot:
    """Local stand-in for the API: deals real cards, plays a scripted random legal opponent, answers like Slumbot
    (old_action, action, client_pos, hole_cards, board, winnings, bot_hole_cards, token, error_msg). Exercises min-raises,
    all-ins (with and without trailing slashes), check-arounds and folds on every street."""

    def __init__(self, seed):
        self.rng = random.Random(seed); self.n = 0; self.h = None

    def _state(self, extra=None):
        h = self.h; p = parse(h['action'])
        nb = 5 if (p.get('over') and not p.get('fold')) else board_len(p['st'])
        r = {'old_action': h['old'], 'action': h['action'], 'client_pos': h['cp'], 'hole_cards': h['client'], 'board': h['board'][:nb], 'token': 'fake-token'}
        if p.get('over'):
            if p.get('fold'):
                w = -p['contrib'][h['cp']] if p['folder'] == h['cp'] else p['contrib'][1 - h['cp']]
            else:
                a, b = best7(h['client'] + h['board']), best7(h['bot'] + h['board'])
                w = 0 if a == b else (p['contrib'][1 - h['cp']] if a > b else -p['contrib'][h['cp']])
            r['winnings'] = w; r['bot_hole_cards'] = h['bot']
        return r

    def _bot_act(self):
        h = self.h; p = parse(h['action']); L = legal(p); rng = self.rng; x = rng.random()
        if not L['can_check'] and x < 0.22: a = 'f'
        elif x < 0.6 or not L['can_raise']: a = 'k' if L['can_check'] else 'c'
        else:
            y = rng.random()
            if y < 0.3: to = L['min_to']
            elif y < 0.45: to = L['max_to']
            else: to = rng.randint(L['min_to'], max(L['min_to'], min(L['max_to'], L['min_to'] + 3 * (sum(p['contrib']) + 1))))
            a = 'b%d' % to
        self._append(a)

    def _append(self, a):
        h = self.h; before = parse(h['action']); h['action'] += a; p = parse(h['action'])
        if p.get('allin') and p.get('over') and self.rng.random() < 0.5:
            h['action'] += '/' * (3 - before['st'])  # all-in call: trailing slashes for the skipped streets (both forms are legal)
        elif not p.get('over') and p['st'] > before['st']:
            h['action'] += '/'

    def _run(self):
        while True:
            p = parse(self.h['action'])
            if p.get('over') or p['pos'] == self.h['cp']: return
            self._bot_act()

    def new_hand(self, token):
        self.n += 1
        deck = [r + s for r in RANKS for s in 'cdhs']; self.rng.shuffle(deck)
        self.h = {'cp': self.n % 2, 'client': deck[0:2], 'bot': deck[2:4], 'board': deck[4:9], 'action': '', 'old': ''}
        self._run()
        return self._state()

    def act(self, token, incr):
        h = self.h
        if h is None or parse(h['action']).get('over'): return {'error_msg': 'Unexpected action'}
        p = parse(h['action'] + incr)
        if 'error' in p: return {'error_msg': 'Illegal action: ' + p['error']}
        h['old'] = h['action']; self._append(incr); self._run()
        return self._state()


# ---------------------------------------------------------------- real Slumbot
class RealSlumbot:
    def __init__(self, gap):
        self.gap = max(0.5, gap); self.last = 0.0; self.requests = 0; self.retries = 0
        self.ctx = ssl.create_default_context(cafile='/etc/ssl/cert.pem') if os.path.exists('/etc/ssl/cert.pem') else ssl.create_default_context()

    def _post(self, ep, data):
        delay = 2.0
        for attempt in range(14):
            wait = self.last + self.gap - time.time()
            if wait > 0: time.sleep(wait)
            self.last = time.time(); self.requests += 1
            req = urllib.request.Request(HOST + ep, data=json.dumps(data).encode(), headers={'Content-Type': 'application/json', 'User-Agent': UA})
            try:
                with urllib.request.urlopen(req, timeout=40, context=self.ctx) as r:
                    return json.loads(r.read())
            except urllib.error.HTTPError as e:
                body = e.read()
                if e.code < 500:
                    try: return json.loads(body)
                    except ValueError: return {'error_msg': 'HTTP %d' % e.code}
                err = 'HTTP %d' % e.code
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
                err = repr(e)
            self.retries += 1
            log('request failed (%s), retry %d in %.0f s' % (err, attempt + 1, delay))
            time.sleep(delay); delay = min(240.0, delay * 2)
        raise RuntimeError('Slumbot unreachable after retries')

    def new_hand(self, token):
        return self._post('new_hand', {'token': token} if token else {})

    def act(self, token, incr):
        return self._post('act', {'token': token, 'incr': incr})


# ---------------------------------------------------------------- the jsc bridge
class Bridge:
    def __init__(self, args, errpath):
        self.err = open(errpath, 'a')
        cmd = [JSC, 'sim/bench/ext/bridge.js', '--', 'arch=' + args.arch, 'caps=' + str(args.caps), 'det=1', 'seed=' + str(args.seed)]
        self.p = subprocess.Popen(cmd, cwd=POKER, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err, text=True, bufsize=1)

    def call(self, req, timeout=900):
        self.p.stdin.write(json.dumps(req) + '\n'); self.p.stdin.flush()
        deadline = time.time() + timeout
        while True:
            r, _, _ = select.select([self.p.stdout], [], [], max(0.1, deadline - time.time()))
            if not r:
                raise RuntimeError('bridge timeout')
            line = self.p.stdout.readline()
            if not line:
                raise RuntimeError('bridge exited (code %s)' % self.p.poll())
            line = line.strip()
            if line.startswith('{'):
                try:
                    o = json.loads(line)
                    if 'ok' in o: return o
                except ValueError:
                    pass
            self.err.write('bridge stdout: ' + line + '\n'); self.err.flush()

    def close(self):
        try:
            self.call({'cmd': 'quit'}, timeout=30)
        except Exception:
            pass
        try: self.p.wait(timeout=10)
        except Exception: self.p.kill()


# ---------------------------------------------------------------- main loop
STOP = False


def _stop(sig, frm):
    global STOP
    STOP = True
    log('signal %d: finishing the current hand, then saving and exiting' % sig)


def hand_seed(seed, i):
    return ((seed * 1000003) ^ (i * 2654435761)) & 0xffffffff or 1


def play_hand(server, bridge, token, i, seed):
    t0 = time.time(); decs = []; http = 0
    r = server.new_hand(token); http += 1
    if r.get('token'): token = r['token']
    rec = {'i': i}
    if 'error_msg' in r:
        return token, dict(rec, error='new_hand: ' + r['error_msg'])
    cp, hole = r.get('client_pos'), r.get('hole_cards')
    base = {'hand': i, 'seed': hand_seed(seed, i), 'client_pos': cp, 'hole': hole}
    while 'winnings' not in r:
        rep = bridge.call(dict(base, cmd='act', board=r.get('board') or [], action=r.get('action') or ''))
        if not rep.get('ok'):
            return token, dict(rec, client_pos=cp, hole=hole, action=r.get('action'), board=r.get('board'), error='bridge act: ' + rep.get('error', '?'))
        d = rep['dec']; d['incr'] = rep['incr']; d['at'] = r.get('action') or ''; decs.append(d)
        r2 = server.act(token, rep['incr']); http += 1
        if r2.get('token'): token = r2['token']
        if 'error_msg' in r2:
            return token, dict(rec, client_pos=cp, hole=hole, action=r.get('action'), board=r.get('board'), decs=decs, error='slumbot act %s: %s' % (rep['incr'], r2['error_msg']))
        r = r2
    action = r.get('action') or ''
    p = parse(action)
    showdown = not p.get('fold')
    shown = r.get('bot_hole_cards') if showdown else None  # only a showdown makes Slumbot's cards public
    rep = bridge.call(dict(base, cmd='end', board=r.get('board') or [], action=action, shown=shown, winnings=r['winnings']))
    rec.update(client_pos=cp, hole=hole, board=r.get('board') or [], action=action, winnings=r['winnings'], showdown=showdown,
               slumbot_shown=shown, api_bot_cards=r.get('bot_hole_cards'), baseline_winnings=r.get('baseline_winnings'),
               session_hands=r.get('session_num_hands'), decs=decs, http=http, secs=round(time.time() - t0, 2),
               think_ms=sum(d.get('ms') or 0 for d in decs), maps=sum(1 for d in decs if d.get('map')),
               allin=bool(p.get('allin')), allin_street=p.get('allin_street'))
    if not rep.get('ok'):
        rec['error'] = 'bridge end: ' + rep.get('error', '?')
    else:
        rec['engine_net'] = rep['net']
        if rep['net'] != r['winnings']:
            rec['error'] = 'net mismatch: engine %s slumbot %s' % (rep['net'], r['winnings'])
        if not showdown and rep.get('parseNet') is not None and rep['parseNet'] != r['winnings']:
            rec['error'] = 'fold net mismatch: parse %s slumbot %s' % (rep['parseNet'], r['winnings'])
    return token, rec


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--run', default=None, help='run name (log file out/slumbot/<run>.jsonl); default baseline / dry')
    ap.add_argument('--hands', type=int, default=20, help='total hands wanted in the run file (resumes from what is there)')
    ap.add_argument('--dry', action='store_true', help='offline: local fake Slumbot (scripted random legal opponent)')
    ap.add_argument('--arch', default='machine', help='Elite archetype (machine, predator, ...)')
    ap.add_argument('--caps', default='1', help='iteration-cap multiplier (1 = browser-equivalent search)')
    ap.add_argument('--seed', type=int, default=1, help='seed for Elite\'s per-hand RNG streams')
    ap.add_argument('--gap', type=float, default=0.55, help='seconds between requests (>= 0.5 enforced for the real API)')
    ap.add_argument('--snap-every', type=int, default=50)
    ap.add_argument('--max-errors', type=int, default=25, help='stop after this many consecutive-ish errors (resets on 50 clean hands)')
    a = ap.parse_args()
    run = a.run or ('dry' if a.dry else 'baseline')
    os.makedirs(OUT, exist_ok=True)
    path, snap, lock = [os.path.join(OUT, run + x) for x in ('.jsonl', '.snap.json', '.lock')]
    # one client at a time (Slumbot's terms): a global lock for real runs, a per-run lock for dry ones
    glock = os.path.join(OUT, 'REAL_CLIENT.lock') if not a.dry else lock
    if os.path.exists(glock):
        try:
            pid = int(open(glock).read().strip() or 0); os.kill(pid, 0)
            sys.exit('another client is running (pid %d, %s)' % (pid, glock))
        except (ValueError, ProcessLookupError, PermissionError):
            pass
    open(glock, 'w').write(str(os.getpid()))
    signal.signal(signal.SIGTERM, _stop); signal.signal(signal.SIGINT, _stop)
    done = 0
    if os.path.exists(path):
        with open(path) as f: done = sum(1 for ln in f if ln.strip())
    server = FakeSlumbot(a.seed * 7919 + done) if a.dry else RealSlumbot(a.gap)
    bridge = Bridge(a, os.path.join(OUT, run + '.bridge.err'))
    restore = None
    if os.path.exists(snap):
        try:
            s = json.load(open(snap)); restore = s['snap']
            log('restoring Elite\'s opponent model from %s (%d hands; log has %d)' % (snap, s.get('hands', -1), done))
        except Exception as e:
            log('snapshot unreadable (%r): starting with a fresh opponent model' % e)
    rep = bridge.call({'cmd': 'init', 'restore': restore}, timeout=120)
    if not rep.get('ok'): sys.exit('bridge init failed: %s' % rep)
    log('run %s: %d hands logged, target %d, %s, Elite %s caps %s' % (run, done, a.hands, 'DRY (fake Slumbot)' if a.dry else 'slumbot.com', rep['arch'], a.caps))
    token, t0, n0, errs, clean, tot = None, time.time(), done, 0, 0, 0

    def save_snap():
        r = bridge.call({'cmd': 'snapshot'}, timeout=120)
        if r.get('ok'):
            tmp = snap + '.tmp'
            json.dump({'hands': done, 'time': time.time(), 'snap': r['snap']}, open(tmp, 'w')); os.replace(tmp, snap)

    try:
        with open(path, 'a') as f:
            while done < a.hands and not STOP:
                i = done + 1
                try:
                    token, rec = play_hand(server, bridge, token, i, a.seed)
                except RuntimeError as e:
                    if 'bridge' in str(e):
                        log('fatal bridge problem: %s' % e); break
                    log('fatal: %s' % e); break
                rec['t'] = round(time.time(), 1)
                f.write(json.dumps(rec, separators=(',', ':')) + '\n'); f.flush()
                done += 1
                if 'error' in rec:
                    errs += 1; clean = 0
                    log('hand %d ERROR: %s' % (i, rec['error']))
                    if errs >= a.max_errors:
                        log('too many errors, stopping'); break
                else:
                    tot += rec['winnings']; clean += 1
                    if clean >= 50: errs = 0
                if done % a.snap_every == 0: save_snap()
                if done % 25 == 0 or done == a.hands:
                    el = time.time() - t0; rate = (done - n0) / el * 3600 if el > 0 else 0
                    log('hands %d/%d  %.0f hands/h  this session %+.1f bb/100 over %d  ETA %.1f h' % (
                        done, a.hands, rate, tot / BB * 100 / max(1, done - n0), done - n0, (a.hands - done) / rate if rate else 0))
                    json.dump({'run': run, 'hands': done, 'target': a.hands, 'rate_per_h': round(rate), 'time': time.time()}, open(os.path.join(OUT, run + '.progress.json'), 'w'))
        save_snap()
    finally:
        bridge.close()
        try: os.remove(glock)
        except OSError: pass
    log('stopped at %d hands' % done)


if __name__ == '__main__':
    main()
