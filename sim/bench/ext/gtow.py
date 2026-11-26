#!/usr/bin/env python3
"""GTO Wizard Benchmark client: the app's Elite bot (sim/bench/ext/bridge.js, unchanged) plays GTO Wizard AI.

  python3 sim/bench/ext/gtow.py --check                               # auth check + current server-side results (no hands)
  python3 sim/bench/ext/gtow.py --run smoke --hands 10                # real API (resumable: re-run to continue)
  python3 sim/bench/ext/gtow.py --dry --run dry --hands 300           # offline: local fake GTO Wizard server
  python3 sim/bench/ext/gtow.py --summary --run main                  # per-hand AIVAT sums from the log + /results

Service: GTO Wizard Benchmark (https://benchmark.gtowizard.com; API https://researcher.gtowizard.com, OpenAPI at
/openapi.json, Swagger at /docs). Game "HUNL 200BB": heads-up NLHE, blinds 50/100, 20,000-chip stacks reset each hand,
scored server-side with AIVAT. Terms (benchmark.gtowizard.com/terms, read 2026-11-26): play only (no solver queries,
no systematic querying to extract the strategy), the agent must act autonomously, no rate-limit evasion, keep the key
secret. FAQ caps: 10,000 hands/day, 25,000/week, 50,000/month per user and game (UTC resets). This client:
  - plays ONE hand at a time (the API allows ~20 concurrent hands; we use 1), refuses to start if another real gtow
    client holds out/gtow/REAL_CLIENT.lock;
  - waits >= --gap seconds (>= 0.2 enforced) between requests, backs off exponentially on 429/5xx/network errors
    (honours Retry-After), and stops on 401/403;
  - counts hands from every out/gtow/*.jsonl (real runs) and stops below the day/week/month caps (--cap-day etc.);
  - reads the API key from ~/.config/gtowizard/api_key at runtime only (header X-API-Key). The key is never printed,
    logged or written anywhere; every logged string passes through redact().

Translation: GTO Wizard's game_state.action_history (['b250','c','_','k','b300',...], '_' = end of round, bX = the
bettor's cumulative chips on that round) is turned into the Slumbot action string bridge.js already understands
('b250c/kb300'), so the bridge's whole mirroring / legality / echo / chip checks are reused untouched. Every decision
cross-checks GTO Wizard's raise_range and both players' stacks against the parsed state, and the hand end checks
GTO Wizard's winnings against the engine's net, so a wrong reading of the format shows up as an error, not as noise.

Information rule (hard): the bridge gets Elite's own hole cards, the board as revealed and the action history.
GTO Wizard's hole cards are passed only at a showdown (public then). If the API ever returns them otherwise (mid-hand,
or after a fold) they are logged as api_bot_cards for evaluation only and never sent to the bridge.

Log: out/gtow/<run>.jsonl, one line per hand, the same fields as the Slumbot log (so report.js works on it) plus
gtow_hand_id, aivat (server per-hand AIVAT score, chips) and positions. Elite's opponent model is snapshotted to
<run>.snap.json and restored on resume. Hands left unfinished on the server (crash, kill) are finished first on resume.
"""
import argparse, datetime, json, os, random, re, signal, ssl, sys, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slumbot as SL  # parse / legal / board_len / FakeSlumbot / Bridge (imported, not modified)

OUT = os.path.join(HERE, 'out', 'gtow')
API = 'https://researcher.gtowizard.com'
GAME = 'HUNL 200BB'
KEY_FILE = os.path.expanduser('~/.config/gtowizard/api_key')
UA = 'poker-research-client/1.0'
SB, BB, STACK = SL.SB, SL.BB, SL.STACK
log = SL.log
_KEY = None


def redact(s):
    s = str(s)
    if _KEY:
        s = s.replace(_KEY, '<redacted>')
    return s


# ---------------------------------------------------------------- format translation (pure; tested by test_gtow.py)
class ProtoError(Exception):
    pass


CARD = re.compile(r'(10|[2-9TJQKA])([CDHS])', re.I)


def cards(s):
    """'AhKd' / 'Ah Kd' / 'Ah,Kd' / ['Ah','Kd'] / None -> ['Ah','Kd']"""
    if s is None:
        return []
    if isinstance(s, list):
        s = ' '.join(s)
    out = []
    for r, u in CARD.findall(s):
        out.append(('T' if r == '10' else r.upper()) + u.lower())
    if len(''.join(out)) != len(re.sub(r'[\s,\[\]\'"|-]', '', s).replace('10', 'T')):
        raise ProtoError('unreadable cards %r' % s)
    if len(set(out)) != len(out):
        raise ProtoError('duplicate cards %r' % s)
    return out


def _num(x):
    v = float(x)
    if v != int(v):
        raise ProtoError('fractional chips %r' % x)
    return int(v)


def to_action(history):
    """GTO Wizard action_history -> Slumbot action string (validated by slumbot.parse). Returns (action, parse)."""
    toks = [str(t).strip() for t in (history or []) if str(t).strip() != '']
    # tolerate explicit blind posts at the start (never legal raises: b50 < min raise to 200)
    if len(toks) >= 2 and toks[0].lower() in ('b50', 'sb50', 'p50') and toks[1].lower() in ('b100', 'bb100', 'p100'):
        toks = toks[2:]
    s = ''
    for t in toks:
        tl = t.lower()
        if tl in ('_', '/'):
            s += '/'
        elif tl in ('k', 'c', 'f'):
            s += tl
        elif tl[0] in 'br' and len(tl) > 1:
            s += 'b%d' % _num(tl[1:])
        else:
            raise ProtoError('unknown action token %r' % t)
    p = SL.parse(s)
    if 'error' in p:  # trailing round-ends the Slumbot grammar does not want (river close, partial all-in run-outs)
        s2 = s.rstrip('/')
        p2 = SL.parse(s2)
        if 'error' in p2:
            raise ProtoError('action %r -> %r: %s' % (history, s, p['error']))
        s, p = s2, p2
    elif p.get('over'):
        s2 = s.rstrip('/')
        if s2 != s and 'error' not in SL.parse(s2):
            s, p = s2, SL.parse(s2)
    return s, p


def incr_to_req(incr):
    """bridge incr ('k','c','f','bN') -> ActRequest body"""
    if incr in ('k', 'c', 'f'):
        return {'action': incr}
    m = re.fullmatch(r'b(\d+)', incr)
    if not m:
        raise ProtoError('bad incr %r' % incr)
    return {'action': 'b', 'amount': int(m.group(1))}


def _is_gtow(pl):
    n = str(pl.get('name', '')).lower().replace(' ', '_')
    return n == 'gto_wizard' or 'gto' in n or 'wizard' in n


def _pos_side(s):
    s = str(s or '').upper().replace(' ', '')
    if s in ('SB', 'BTN', 'BU', 'BUTTON', 'D', 'DEALER', 'SB/BTN', 'BTN/SB', 'SMALLBLIND', 'SMALL_BLIND'):
        return 1
    if s in ('BB', 'BIGBLIND', 'BIG_BLIND'):
        return 0
    return None


def read_state(resp, known_cp=None):
    """GameServiceResponse -> dict(action, p, cp, hole, board, bot_cards, over, winnings, aivat, positions, ...).
    cp = Slumbot client_pos (1 = Elite is SB/button, 0 = BB). Raises ProtoError on anything inconsistent."""
    gs = resp['game_state']
    action, p = to_action(gs.get('action_history'))
    players = gs.get('players') or []
    if len(players) != 2:
        raise ProtoError('%d players' % len(players))
    gi = [i for i, pl in enumerate(players) if _is_gtow(pl)]
    if len(gi) != 1:
        raise ProtoError('cannot tell GTO Wizard from the user in players %r' % [pl.get('name') for pl in players])
    me, gw = players[1 - gi[0]], players[gi[0]]
    votes = {}
    side = _pos_side(me.get('position'))
    gside = _pos_side(gw.get('position'))
    if side is not None:
        votes['position'] = side
    if gside is not None:
        votes['gtow_position'] = 1 - gside
    over = bool(gs.get('is_hand_over'))
    pta = gs.get('player_to_act')
    if not over and not p['over'] and pta in ('user', 'gto_wizard'):
        votes['to_act'] = p['pos'] if pta == 'user' else 1 - p['pos']
    if p.get('fold') and 'has_gto_wizard_folded' in gs:
        votes['folder'] = 1 - p['folder'] if gs['has_gto_wizard_folded'] else p['folder']
    if known_cp is not None:
        votes['known'] = known_cp
    if not votes:
        raise ProtoError('cannot tell the seats (positions %r / %r)' % (me.get('position'), gw.get('position')))
    if len(set(votes.values())) != 1:
        raise ProtoError('seat evidence disagrees: %r' % votes)
    cp = next(iter(votes.values()))
    if over != bool(p['over']):
        raise ProtoError('is_hand_over %s but action %r over=%s' % (over, action, p['over']))
    if not over:
        if pta != ('user' if p['pos'] == cp else 'gto_wizard'):
            raise ProtoError('player_to_act %r but action %r says pos %d (client_pos %d)' % (pta, action, p['pos'], cp))
        # stacks: what is behind = 20000 - chips in (catches a different bX convention at once)
        for pl, pos in ((me, cp), (gw, 1 - cp)):
            if 'stack' in pl and pl['stack'] is not None and _num(pl['stack']) != STACK - p['contrib'][pos]:
                raise ProtoError('stack %s for %s, action %r implies %d' % (pl['stack'], pl.get('name'), action, STACK - p['contrib'][pos]))
    hole = cards(me.get('hole_cards'))
    if len(hole) != 2:
        raise ProtoError('own hole cards %r' % me.get('hole_cards'))
    board = cards(gs.get('board_cards'))
    bot = cards(gw.get('hole_cards')) or None
    if bot is not None and len(bot) != 2:
        raise ProtoError('GTO Wizard cards %r' % gw.get('hole_cards'))
    if not over:
        if len(board) != SL.board_len(p['st']):
            raise ProtoError('board %r on street %d' % (board, p['st']))
    elif not p.get('fold') and len(board) != 5:
        raise ProtoError('showdown with board %r' % board)
    return dict(action=action, p=p, cp=cp, hole=hole, board=board, bot_cards=bot, over=over,
                winnings=gs.get('winnings'), aivat=gs.get('aivat_score'), positions=[me.get('position'), gw.get('position')],
                legal=gs.get('legal_actions'), rr=gs.get('raise_range'), hand_id=resp.get('hand_id'), to_act=pta)


def check_legal(st):
    """GTO Wizard's legal_actions / raise_range against the Slumbot-rule legal set, for Elite's decision point."""
    L = SL.legal(st['p'])
    la = set(st['legal'] or [])
    want = {'k'} if L['can_check'] else {'f', 'c'}
    if L['can_raise']:
        want.add('b')
    problems = []
    if la != want:
        problems.append('legal %s vs %s' % (sorted(la), sorted(want)))
    rr = st['rr']
    if 'b' in la and rr:
        lo, hi = _num(rr['min']), _num(rr['max'])
        if (lo, hi) != (L['min_to'], L['max_to']):
            problems.append('raise_range [%d,%d] vs [%d,%d]' % (lo, hi, L['min_to'], L['max_to']))
    return problems, L


# ---------------------------------------------------------------- real API
class Real:
    def __init__(self, gap):
        global _KEY
        try:
            st = os.stat(KEY_FILE)
            if st.st_mode & 0o077:
                log('warning: %s is readable by others (mode %o); chmod 600 it' % (KEY_FILE, st.st_mode & 0o777))
            _KEY = open(KEY_FILE).read().strip()
        except OSError as e:
            sys.exit('no API key at %s (%s)' % (KEY_FILE, e.strerror))
        if not _KEY:
            sys.exit('empty API key file')
        self.gap = max(0.2, gap); self.last = 0.0; self.requests = 0; self.retries = 0
        self.ctx = ssl.create_default_context(cafile='/etc/ssl/cert.pem') if os.path.exists('/etc/ssl/cert.pem') else ssl.create_default_context()

    def _req(self, method, path, body=None, tries=12):
        delay = 2.0
        for attempt in range(tries):
            wait = self.last + self.gap - time.time()
            if wait > 0:
                time.sleep(wait)
            self.last = time.time(); self.requests += 1
            h = {'Accept': 'application/json', 'User-Agent': UA, 'X-API-Key': _KEY}
            data = None
            if body is not None:
                data = json.dumps(body).encode(); h['Content-Type'] = 'application/json'
            req = urllib.request.Request(API + path, data=data, headers=h, method=method)
            ra = None
            try:
                with urllib.request.urlopen(req, timeout=180, context=self.ctx) as r:
                    return json.loads(r.read())
            except urllib.error.HTTPError as e:
                txt = redact(e.read().decode('utf-8', 'replace')[:400])
                if e.code in (401, 403):
                    raise Fatal('HTTP %d %s (key not accepted: check approval / the key file)' % (e.code, txt))
                if e.code not in (429, 500, 502, 503, 504):
                    raise ApiError(e.code, txt)
                err = 'HTTP %d %s' % (e.code, txt[:120])
                ra = e.headers.get('Retry-After') if e.headers else None
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
                err = redact(repr(e))
            self.retries += 1
            d = delay
            try:
                if ra:
                    d = max(d, min(900.0, float(ra)))
            except ValueError:
                pass
            log('request %s %s failed (%s), retry %d in %.0f s' % (method, path.split('?')[0], err, attempt + 1, d))
            time.sleep(d); delay = min(300.0, delay * 2)
        raise Fatal('API unreachable after %d tries' % tries)

    def new_hand(self):
        return self._req('POST', '/hands', {'game_name': GAME})

    def act(self, hand_id, body):
        return self._req('POST', '/hands/%d/act' % int(hand_id), body)

    def in_progress(self):
        return self._req('GET', '/hands/in-progress?game_name=' + urllib.parse.quote(GAME))

    def results(self):
        return self._req('GET', '/results?game_name=' + urllib.parse.quote(GAME))


class Fatal(Exception):
    pass


class ApiError(Exception):
    def __init__(self, code, txt):
        Exception.__init__(self, 'HTTP %d %s' % (code, txt)); self.code = code


# ---------------------------------------------------------------- fake server (offline): GTO Wizard's JSON shape
class Fake:
    """Wraps slumbot.FakeSlumbot (real deals, random legal opponent incl. min-raises / all-ins / folds on every street)
    and answers in GTO Wizard's GameServiceResponse shape. Variants exercised at random: '_' after an all-in call or
    not, a trailing '_' at the river, hole/board card spellings. Opponent cards are returned at every hand end (folds
    included), like a leaky API would, to test that only showdowns reach the bridge."""

    def __init__(self, seed):
        self.f = SL.FakeSlumbot(seed); self.rng = random.Random(seed + 1); self.id = 1000; self.r = None

    def _hist(self, action):
        out = []; i = 0
        while i < len(action):
            c = action[i]
            if c == '/':
                out.append('_'); i += 1
            elif c == 'b':
                j = i + 1
                while j < len(action) and action[j].isdigit(): j += 1
                out.append(action[i:j]); i = j
            else:
                out.append(c); i += 1
        p = SL.parse(action)
        if p.get('allin') and p.get('over'):
            while out and out[-1] == '_': out.pop()
            out += ['_'] * self.rng.choice([0, 1, 3 - p['allin_street']])
        elif p.get('over') and not p.get('fold') and self.rng.random() < 0.5:
            out.append('_')
        return out

    def _resp(self, r):
        cp = r['client_pos']; action = r['action']; p = SL.parse(action); over = p.get('over', False)
        L = None if over else SL.legal(p)
        mine = p['pos'] == cp if not over else False
        sep = self.rng.choice(['', ' '])
        me = {'name': 'user', 'stack': STACK - p['contrib'][cp] if not over else STACK + r.get('winnings', 0),
              'position': 'SB' if cp == 1 else 'BB', 'hole_cards': sep.join(r['hole_cards'])}
        gw = {'name': 'gto_wizard', 'stack': STACK - p['contrib'][1 - cp] if not over else STACK - r.get('winnings', 0),
              'position': 'BB' if cp == 1 else 'SB', 'hole_cards': ''.join(r['bot_hole_cards']) if over else None}
        legal = []
        if mine:
            legal = ['k'] if L['can_check'] else ['f', 'c']
            if L['can_raise']:
                legal.append('b')
        gs = {'street': ['preflop', 'flop', 'turn', 'river'][p['st']], 'common_pot': 0, 'total_pot': sum(p['contrib']),
              'board_cards': ''.join(r['board']), 'is_hand_over': over,
              'player_to_act': None if over else ('user' if mine else 'gto_wizard'),
              'players': [me, gw] if self.rng.random() < 0.5 else [gw, me], 'legal_actions': legal,
              'raise_range': {'min': L['min_to'], 'max': L['max_to']} if mine and 'b' in legal else None,
              'action_history': self._hist(action), 'has_gto_wizard_folded': bool(p.get('fold') and p['folder'] != cp),
              'winnings': float(r['winnings']) if over else None, 'aivat_score': float(r['winnings']) * 0.5 if over else None}
        return {'hand_id': self.id, 'game': {'game_id': 1, 'game_name': GAME, 'game_format': 'HUNL', 'starting_stack': STACK,
                                             'blinds': [SB, BB], 'stack_reset_per_hand': True}, 'game_state': gs}

    def new_hand(self):
        self.id += 1; self.r = self.f.new_hand(None); return self._resp(self.r)

    def act(self, hand_id, body):
        if hand_id != self.id:
            raise ApiError(404, 'no such hand')
        incr = body['action'] + (str(body['amount']) if body['action'] == 'b' else '')
        r = self.f.act(None, incr)
        if 'error_msg' in r:
            raise ApiError(422, r['error_msg'])
        self.r = r; return self._resp(r)

    def in_progress(self):
        return []

    def results(self):
        return None


# ---------------------------------------------------------------- one hand
def play_hand(server, bridge, i, seed, resp=None, raw=None):
    """resp: an already-started hand (resume of a server-side unfinished hand) -> replayed into the bridge first."""
    t0 = time.time(); decs = []; http = 0; resumed = resp is not None
    if resp is None:
        resp = server.new_hand(); http += 1
    if raw is not None:
        raw.append(resp)
    rec = {'i': i, 'gtow_hand_id': resp.get('hand_id')}
    hid = resp['hand_id']; cp = None; leaked = None; st = None
    try:
        st = read_state(resp); cp = st['cp']
        base = {'hand': i, 'seed': SL.hand_seed(seed, i), 'client_pos': cp, 'hole': st['hole']}
        if resumed:
            base['replay'] = True  # the bridge did not send the Elite actions already on the server
        while not st['over']:
            if st['bot_cards']:
                leaked = st['bot_cards']  # mid-hand opponent cards: evaluator-only, never to the bridge
            probs, L = check_legal(st)
            if probs:
                raise ProtoError('decision point mismatch at %r: %s' % (st['action'], '; '.join(probs)))
            rep = bridge.call(dict(base, cmd='act', board=st['board'], action=st['action']))
            if not rep.get('ok'):
                rec['error'] = 'bridge act: ' + rep.get('error', '?'); break
            d = rep['dec']; d['incr'] = rep['incr']; d['at'] = st['action']; decs.append(d)
            body = incr_to_req(rep['incr'])
            if body['action'] not in (st['legal'] or [body['action']]):
                raise ProtoError('Elite %s not in legal_actions %r' % (rep['incr'], st['legal']))
            try:
                resp = server.act(hid, body); http += 1
            except ApiError as e:
                rec['error'] = 'api act %s: %s' % (rep['incr'], e); break
            if raw is not None:
                raw.append(resp)
            st = read_state(resp, cp)
    except ProtoError as e:
        rec['error'] = 'protocol: %s' % e
    rec.update(client_pos=cp, positions=st and st['positions'], hole=st and st['hole'], board=st and st['board'],
               action=st and st['action'], decs=decs, http=http, resumed=resumed or None)
    if 'error' in rec:
        rec['secs'] = round(time.time() - t0, 2)
        return rec, (None if st is None or st['over'] else hid)
    p = st['p']; showdown = not p.get('fold')
    shown = st['bot_cards'] if showdown else None  # only a showdown makes GTO Wizard's cards public
    w = st['winnings']
    rec.update(winnings=None if w is None else _num(w), aivat=st['aivat'], showdown=showdown, slumbot_shown=shown,
               api_bot_cards=st['bot_cards'] or leaked, leaked_midhand=bool(leaked) or None,
               secs=round(time.time() - t0, 2), think_ms=sum(dd.get('ms') or 0 for dd in decs),
               maps=sum(1 for dd in decs if dd.get('map')), allin=bool(p.get('allin')), allin_street=p.get('allin_street'))
    if w is None:
        rec['error'] = 'hand over without winnings'; return rec, None
    if showdown and not shown:
        rec['error'] = 'showdown without GTO Wizard cards'; return rec, None
    rep = bridge.call(dict(base, cmd='end', board=st['board'], action=st['action'], shown=shown, winnings=rec['winnings']))
    if not rep.get('ok'):
        rec['error'] = 'bridge end: ' + rep.get('error', '?')
    else:
        rec['engine_net'] = rep['net']
        if rep['net'] != rec['winnings']:
            rec['error'] = 'net mismatch: engine %s gtow %s' % (rep['net'], rec['winnings'])
        elif not showdown and rep.get('parseNet') is not None and rep['parseNet'] != rec['winnings']:
            rec['error'] = 'fold net mismatch: parse %s gtow %s' % (rep['parseNet'], rec['winnings'])
    return rec, None


# ---------------------------------------------------------------- caps, lock, summary
def real_counts():
    """hands logged by real gtow runs today / this ISO week / this month (UTC)"""
    now = datetime.datetime.now(datetime.timezone.utc)
    d0 = now.replace(hour=0, minute=0, second=0, microsecond=0)
    w0 = d0 - datetime.timedelta(days=d0.weekday())
    m0 = d0.replace(day=1)
    c = [0, 0, 0]
    if not os.path.isdir(OUT):
        return c
    for fn in os.listdir(OUT):
        if not fn.endswith('.jsonl') or fn.startswith('dry') or fn.endswith('.raw.jsonl'):
            continue
        with open(os.path.join(OUT, fn)) as f:
            for ln in f:
                try:
                    r = json.loads(ln)
                except ValueError:
                    continue
                if r.get('dry') or not r.get('t') or not r.get('gtow_hand_id'):
                    continue
                t = datetime.datetime.fromtimestamp(r['t'], datetime.timezone.utc)
                c[0] += t >= d0; c[1] += t >= w0; c[2] += t >= m0
    return c


def summarize(path, results=None):
    recs = [json.loads(l) for l in open(path) if l.strip()] if os.path.exists(path) else []
    ok = [r for r in recs if 'error' not in r and r.get('winnings') is not None]
    n = len(ok)
    s = {'hands': len(recs), 'scored': n, 'errors': len(recs) - n}
    if n:
        import statistics
        w = [r['winnings'] / BB for r in ok]
        s['raw_bb100'] = round(100 * sum(w) / n, 2)
        if n > 1:
            s['raw_ci95'] = round(196 * statistics.stdev(w) / n ** 0.5, 2)
        a = [r['aivat'] / BB for r in ok if r.get('aivat') is not None]
        if a:
            s['aivat_hands'] = len(a); s['aivat_bb100'] = round(100 * sum(a) / len(a), 2)
            if len(a) > 1:
                s['aivat_ci95'] = round(196 * statistics.stdev(a) / len(a) ** 0.5, 2)
        s['leaks'] = sum(1 for r in ok if r.get('leaked_midhand'))
        ts = [r['t'] for r in recs if r.get('t')]
        if len(ts) > 1 and ts[-1] > ts[0]:
            s['hands_per_h'] = round((len(ts) - 1) / (ts[-1] - ts[0]) * 3600)
    if results is not None:
        s['server_results'] = results
    return s


STOP = False


def _stop(sig, frm):
    global STOP
    STOP = True
    log('signal %d: finishing the current hand, then saving and exiting' % sig)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--run', default=None, help='run name (out/gtow/<run>.jsonl); default main / dry')
    ap.add_argument('--hands', type=int, default=10, help='total hands wanted in the run file (resumes from what is there)')
    ap.add_argument('--dry', action='store_true', help='offline: local fake GTO Wizard (random legal opponent)')
    ap.add_argument('--check', action='store_true', help='auth check: GET /results and /hands/in-progress, no hands')
    ap.add_argument('--summary', action='store_true', help='summarise the run log (+ server /results unless --dry)')
    ap.add_argument('--arch', default='machine'); ap.add_argument('--caps', default='1'); ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--gap', type=float, default=0.3, help='seconds between requests (>= 0.2 enforced)')
    ap.add_argument('--snap-every', type=int, default=50)
    ap.add_argument('--results-every', type=int, default=250, help='fetch server /results every N hands')
    ap.add_argument('--raw-first', type=int, default=20, help='keep raw API responses for the first N hands (<run>.raw.jsonl)')
    ap.add_argument('--max-errors', type=int, default=10)
    ap.add_argument('--cap-day', type=int, default=9000); ap.add_argument('--cap-week', type=int, default=24000)
    ap.add_argument('--cap-month', type=int, default=48000)
    a = ap.parse_args()
    run = a.run or ('dry' if a.dry else 'main')
    os.makedirs(OUT, exist_ok=True)
    path, snap, lockp, rawp, resp_p = [os.path.join(OUT, run + x) for x in ('.jsonl', '.snap.json', '.lock', '.raw.jsonl', '.results.json')]

    if a.check:
        srv = Real(a.gap)
        try:
            log('results: %s' % json.dumps(srv.results()))
            ip = srv.in_progress()
            log('in-progress hands: %d' % len(ip))
        except (Fatal, ApiError) as e:
            log('check failed: %s' % redact(e)); sys.exit(2)
        return
    if a.summary:
        res = None
        if not a.dry:
            try:
                res = Real(a.gap).results()
            except (Fatal, ApiError) as e:
                res = {'error': redact(e)}
        print(json.dumps(summarize(path, res), indent=1)); return

    glock = os.path.join(OUT, 'REAL_CLIENT.lock') if not a.dry else lockp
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
    server = Fake(a.seed * 7919 + done) if a.dry else Real(a.gap)
    bridge = SL.Bridge(a, os.path.join(OUT, run + '.bridge.err'))
    restore = None
    if os.path.exists(snap):
        try:
            s = json.load(open(snap)); restore = s['snap']
            log('restoring Elite\'s opponent model from %s (%d hands; log has %d)' % (snap, s.get('hands', -1), done))
        except Exception as e:
            log('snapshot unreadable (%r): fresh opponent model' % e)
    rep = bridge.call({'cmd': 'init', 'restore': restore}, timeout=120)
    if not rep.get('ok'):
        sys.exit('bridge init failed: %s' % rep)
    log('run %s: %d hands logged, target %d, %s, Elite %s caps %s' % (run, done, a.hands, 'DRY (fake server)' if a.dry else API, rep['arch'], a.caps))
    t0, n0, errs, clean, tot, aiv = time.time(), done, 0, 0, 0, 0.0

    def save_snap():
        r = bridge.call({'cmd': 'snapshot'}, timeout=120)
        if r.get('ok'):
            tmp = snap + '.tmp'
            json.dump({'hands': done, 'time': time.time(), 'snap': r['snap']}, open(tmp, 'w')); os.replace(tmp, snap)

    def fetch_results():
        if a.dry:
            return
        try:
            res = server.results()
            json.dump({'time': time.time(), 'hands_logged': done, 'results': res}, open(resp_p, 'w'), indent=1)
            log('server results: %s' % json.dumps(res))
        except (ApiError, Fatal) as e:
            log('results fetch failed: %s' % redact(e))

    pending = []
    try:
        if not a.dry:
            try:
                pending = server.in_progress() or []
            except ApiError as e:
                log('in-progress fetch failed: %s' % redact(e))
            if pending:
                log('%d unfinished hand(s) on the server: finishing them first' % len(pending))
        with open(path, 'a') as f, open(rawp, 'a') as rf:
            while done < a.hands and not STOP:
                if not a.dry:
                    cd, cw, cm = real_counts()
                    if cd >= a.cap_day or cw >= a.cap_week or cm >= a.cap_month:
                        log('hand caps reached (today %d, week %d, month %d): stopping; re-run after the UTC reset' % (cd, cw, cm)); break
                i = done + 1
                raw = [] if done < a.raw_first else None
                try:
                    rec, open_hid = play_hand(server, bridge, i, a.seed, resp=pending.pop(0) if pending else None, raw=raw)
                except Fatal as e:
                    log('fatal: %s' % redact(e)); break
                except RuntimeError as e:
                    log('fatal bridge problem: %s' % redact(e)); break
                rec['t'] = round(time.time(), 1)
                if a.dry:
                    rec['dry'] = True
                f.write(json.dumps(rec, separators=(',', ':')) + '\n'); f.flush()
                if raw is not None:
                    rf.write(json.dumps({'i': i, 'responses': raw}, separators=(',', ':')) + '\n'); rf.flush()
                done += 1
                if 'error' in rec:
                    errs += 1; clean = 0
                    log('hand %d ERROR: %s' % (i, redact(rec['error'])))
                    if open_hid is not None:
                        log('hand %s left open on the server (finished by replay on the next start)' % open_hid)
                    if errs >= a.max_errors:
                        log('too many errors, stopping'); break
                else:
                    tot += rec['winnings']; aiv += rec.get('aivat') or 0; clean += 1
                    if clean >= 50: errs = 0
                if done % a.snap_every == 0: save_snap()
                if done % a.results_every == 0: fetch_results()
                if done % 25 == 0 or done == a.hands or done - n0 <= 10:
                    el = time.time() - t0; rate = (done - n0) / el * 3600 if el > 0 else 0
                    log('hands %d/%d  %.0f hands/h  session raw %+.1f bb/100, server AIVAT %+.1f bb/100 over %d  ETA %.1f h' % (
                        done, a.hands, rate, tot / BB * 100 / max(1, done - n0), aiv / BB * 100 / max(1, done - n0), done - n0,
                        (a.hands - done) / rate if rate else 0))
                    json.dump({'run': run, 'hands': done, 'target': a.hands, 'rate_per_h': round(rate), 'time': time.time()}, open(os.path.join(OUT, run + '.progress.json'), 'w'))
        save_snap()
        fetch_results()
    finally:
        bridge.close()
        try: os.remove(glock)
        except OSError: pass
    log('stopped at %d hands' % done)


if __name__ == '__main__':
    main()
