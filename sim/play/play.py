#!/usr/bin/env python3
"""Play hands against the app's Elite bot from a terminal, one decision per command (built for an LLM agent).

  python3 sim/play/play.py new --format hu200 --elite-seat bb --session pilot   # new session, deals hand 1
  python3 sim/play/play.py state                     # the current decision point (or the result of the last hand)
  python3 sim/play/play.py act call                  # fold | check | call | bet X | raise X | allin   (X = bb, street total)
  python3 sim/play/play.py next                      # deal the next hand
  python3 sim/play/play.py note "Elite overfolds the turn here"
  python3 sim/play/play.py summary [--aivat]         # net bb, bb/100 with a 95% CI, by position
  python3 sim/play/play.py review 7                  # a finished hand: Elite's cards and every Elite decision
  python3 sim/play/play.py list | stop               # sessions / stop the session's engine process

Formats: day6 is the app's cash day (six seats, five Elite bots, $1000 each, blinds 25/50, chips carry over, no rebuys; it ends
when you bust or win every chip, and a new day starts with a new table). hu200 / hu100 (heads-up, blinds 50/100, stacks reset every hand: the GTO Wizard / Slumbot set-up) and 6max20
(six seats, five Elite bots, 20bb reset every hand, blinds 25/50: the dup.js benchmark table). Every command after `new`
works on the last session used (sim/play/out/CURRENT) unless --session is given.

Elite: heads-up formats run sim/bench/ext/bridge.js, the same code path as the GTO Wizard and Slumbot clients
(sim/play/hu_host.js loads it unchanged); 6max20 runs sim/play/six_host.js (BENCH.makeGame, as sim/bench/dup.js).
Both are deterministic (det mode, iteration caps, caps=1, per-hand RNG streams), and Elite's code is loaded from
--root (default: the repo's main checkout), so any worktree build can be played.

State: the engine is one long-lived jsc process per session, kept by a small daemon (this file, `_daemon`) behind a
Unix socket, so Elite's opponent model persists across hands exactly as in a continuous bridge run. Every request sent
to it is logged (SECRET/reqs.jsonl); if the daemon is gone (idle timeout, reboot, `stop`) the next command restarts it
and replays the whole session, checking that every replayed Elite decision is identical to the logged one.

Information rule:
  - Elite never sees the player's cards: heads-up, this script deals and the bridge gets only Elite's own cards, the
    board as it is revealed and the action string (the player's cards only at a showdown); 6max, the engine deals and
    bots read only their seat views (as in every benchmark).
  - Nothing printed by this script shows Elite's cards before the hand is over (showdowns show them, `review` shows
    them afterwards). Everything hidden (Elite's cards, the deck, Elite's decision details, the deal salt, the engine
    request log, snapshots) is under sim/play/out/<session>/SECRET/, which `state` never reads. A player is
    honour-bound never to open anything under SECRET/ (nor the .jsonl log of a hand that is not over).

Logs: sim/play/out/<session>.jsonl, one line per finished hand (heads-up: the GTO Wizard log's fields, Elite = `hole`,
`client_pos`, `positions`=[Elite, player], `winnings` = Elite's chips, plus the player's cards and notes; so
sim/bench/ext/report.js runs on hu200 logs) and sim/play/out/<session>.notes.jsonl (notes).
"""
import argparse, fcntl, hashlib, json, math, os, random, re, select, socket, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.environ.get('PLAY_OUT') or os.path.join(HERE, 'out')  # PLAY_OUT: tests only
sys.path.insert(0, os.path.join(REPO, 'sim', 'bench', 'ext'))
import slumbot as SL  # parse / legal / board_len / best7 / hand_seed / JSC (imported, not modified)

JSC = SL.JSC
FORMATS = {
    'hu200': {'kind': 'hu', 'depth': 200, 'n': 2, 'bb': 100},
    'hu100': {'kind': 'hu', 'depth': 100, 'n': 2, 'bb': 100},
    '6max20': {'kind': 'ring', 'depth': 20, 'n': 6, 'bb': 50},
    'day6': {'kind': 'ring', 'depth': 20, 'n': 6, 'bb': 50, 'day': 1},  # the app's cash day: $1000 each, 25/50, chips carry over, no rebuys
}
RING_POS = ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO']  # 6-max: offset of the player's seat from the button
IDLE = int(os.environ.get('PLAY_IDLE', 4 * 3600))  # daemon idle timeout, seconds


class PlayError(Exception):
    pass


# ---------------------------------------------------------------- small helpers
def jload(path, default=None):
    if not os.path.exists(path):
        return default
    with open(path) as f:
        return json.load(f)


def jsave(path, obj):
    tmp = path + '.tmp'
    with open(tmp, 'w') as f:
        json.dump(obj, f, separators=(',', ':'))
    os.replace(tmp, path)


def jappend(path, obj):
    with open(path, 'a') as f:
        f.write(json.dumps(obj, separators=(',', ':')) + '\n')


def jlines(path):
    if not os.path.exists(path):
        return []
    with open(path) as f:
        return [json.loads(l) for l in f if l.strip()]


def fbb(x):
    """bb amount for display: 2.5, 3, 197.5"""
    x = round(float(x), 2)
    return ('%d' % x) if x == int(x) else ('%g' % x)


def main_checkout():
    try:
        common = subprocess.run(['git', '-C', HERE, 'rev-parse', '--path-format=absolute', '--git-common-dir'], capture_output=True, text=True, timeout=10).stdout.strip()
        if common:
            return os.path.dirname(common)
    except Exception:
        pass
    return REPO


def git_rev(root):
    try:
        rev = subprocess.run(['git', '-C', root, 'rev-parse', '--short', 'HEAD'], capture_output=True, text=True, timeout=10).stdout.strip()
        dirty = subprocess.run(['git', '-C', root, 'status', '--porcelain', '--', 'js', 'sim/bench'], capture_output=True, text=True, timeout=10).stdout.strip()
        return rev + ('+dirty' if dirty else '')
    except Exception:
        return None


def mix32(a, b):
    h = (a ^ ((b + 0x9e3779b9) * 0x85ebca6b)) & 0xffffffff
    h ^= h >> 13
    h = (h * 0xc2b2ae35) & 0xffffffff
    h ^= h >> 16
    return h


# ---------------------------------------------------------------- engine transport
class Proc:
    """one jsc host process, line protocol (like slumbot.Bridge)"""

    def __init__(self, cmd, cwd, errpath):
        self.err = open(errpath, 'a')
        self.p = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err, text=True, bufsize=1)

    def call(self, req, timeout=600):
        self.p.stdin.write(json.dumps(req) + '\n')
        self.p.stdin.flush()
        deadline = time.time() + timeout
        while True:
            r, _, _ = select.select([self.p.stdout], [], [], max(0.1, deadline - time.time()))
            if not r:
                raise PlayError('engine timeout')
            line = self.p.stdout.readline()
            if not line:
                raise PlayError('engine exited (code %s)' % self.p.poll())
            line = line.strip()
            if line.startswith('{'):
                try:
                    o = json.loads(line)
                    if 'ok' in o:
                        return o
                except ValueError:
                    pass
            self.err.write('engine stdout: ' + line[:500] + '\n')
            self.err.flush()

    def close(self):
        try:
            self.call({'cmd': 'quit'}, timeout=20)
        except Exception:
            pass
        try:
            self.p.wait(timeout=10)
        except Exception:
            self.p.kill()


def sock_call(path, obj, timeout):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect(path)
        s.sendall((json.dumps(obj) + '\n').encode())
        buf = b''
        while not buf.endswith(b'\n'):
            chunk = s.recv(1 << 16)
            if not chunk:
                break
            buf += chunk
    finally:
        s.close()
    if not buf.strip():
        raise PlayError('empty reply from the engine daemon')
    return json.loads(buf)


def daemon_main(sdir):
    """the per-session engine daemon: owns one jsc host, serves one JSON line per connection on a Unix socket"""
    sec = os.path.join(sdir, 'SECRET')
    cfg = jload(os.path.join(sec, 'engine_cmd.json'))
    path = cfg['sock']
    proc = Proc(cfg['cmd'], cfg['cwd'], os.path.join(sec, 'engine.err'))
    did = '%08x%04x' % (random.getrandbits(32), os.getpid() & 0xffff)
    try:
        os.unlink(path)
    except OSError:
        pass
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(path)
    srv.listen(4)
    srv.settimeout(IDLE)
    jsave(os.path.join(sec, 'daemon.json'), {'pid': os.getpid(), 'id': did, 'sock': path, 'started': time.time()})
    n = 0
    try:
        while True:
            try:
                c, _ = srv.accept()
            except socket.timeout:
                break
            c.settimeout(None)
            buf = b''
            while not buf.endswith(b'\n'):
                chunk = c.recv(1 << 16)
                if not chunk:
                    break
                buf += chunk
            stop = False
            try:
                req = json.loads(buf)
                if req.get('__ping'):
                    rep = {'ok': True, 'id': did, 'n': n, 'pid': os.getpid()}
                elif req.get('__quit'):
                    rep = {'ok': True, 'bye': True}
                    stop = True
                else:
                    n += 1
                    rep = proc.call(req)
            except Exception as e:
                rep = {'ok': False, 'error': 'daemon: %s' % e, 'fatal': True}
                stop = proc.p.poll() is not None
            try:
                c.sendall((json.dumps(rep, separators=(',', ':')) + '\n').encode())
            except Exception:
                pass
            c.close()
            if stop:
                break
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass
        proc.close()


class Engine:
    """the session's engine, through the daemon (or a fresh process per command with PLAY_NO_DAEMON=1)"""

    def __init__(self, S):
        self.S = S
        self.sec = S.sec
        self.st = jload(os.path.join(self.sec, 'engine.json'), {'id': None, 'n': 0})
        self.ready = False
        self.local = None
        self.nodaemon = os.environ.get('PLAY_NO_DAEMON') == '1'
        self.replayed = 0

    @property
    def sock(self):
        return '/tmp/pp-%s.sock' % hashlib.sha1(self.S.dir.encode()).hexdigest()[:12]

    def _cmd(self):
        c = self.S.cfg
        f = FORMATS[c['format']]
        if f['kind'] == 'hu':
            args = ['stack=%d' % (f['depth'] * 100), 'arch=' + c.get('arch', 'machine'), 'caps=%s' % c.get('caps', 1), 'det=1', 'seed=%d' % c['seed']]
            js = os.path.join(HERE, 'hu_host.js')
        else:
            args = ['n=%d' % f['n'], 'depth=%d' % f['depth'], 'seed=%d' % c['seed'], 'caps=%s' % c.get('caps', 1), 'pseat=%d' % (f['n'] - 1), 'opps=' + c.get('opps', 'elite')] + (['day=1'] if f.get('day') else [])
            js = os.path.join(HERE, 'six_host.js')
        return [JSC, js, '--'] + args

    def _ping(self):
        try:
            return sock_call(self.sock, {'__ping': 1}, 3)
        except Exception:
            return None

    def _raw(self, req, timeout=600):
        if self.local:
            return self.local.call(req, timeout)
        return sock_call(self.sock, req, timeout)

    def _start(self):
        jsave(os.path.join(self.sec, 'engine_cmd.json'), {'cmd': self._cmd(), 'cwd': self.S.cfg['root'], 'sock': self.sock})
        if self.nodaemon:
            self.local = Proc(self._cmd(), self.S.cfg['root'], os.path.join(self.sec, 'engine.err'))
            return {'id': 'local', 'n': 0}
        try:
            os.unlink(self.sock)
        except OSError:
            pass
        log = open(os.path.join(self.sec, 'daemon.log'), 'a')
        subprocess.Popen([sys.executable, os.path.abspath(__file__), '_daemon', self.S.dir], stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                         start_new_session=True, close_fds=True)
        t0 = time.time()
        while time.time() - t0 < 30:
            p = self._ping()
            if p:
                return p
            time.sleep(0.05)
        raise PlayError('engine daemon did not start (see %s)' % os.path.join(self.sec, 'daemon.log'))

    def ensure(self):
        if self.ready:
            return
        p = None if self.nodaemon else self._ping()
        if p and p['id'] == self.st['id'] and p['n'] == self.st['n']:
            self.ready = True
            return
        if p:  # a daemon out of step with the files (should not happen): replace it
            try:
                sock_call(self.sock, {'__quit': 1}, 10)
            except Exception:
                pass
            time.sleep(0.2)
        p = self._start()
        reqs = jlines(os.path.join(self.sec, 'reqs.jsonl'))
        if reqs and not self.nodaemon:
            sys.stderr.write('(engine restarted: replaying %d logged requests to rebuild Elite\'s state...)\n' % len(reqs))
        n = 0
        for r in reqs:
            rep = self._raw(r['req'])
            n += 1
            k = rkey(r['req'], rep)
            if k != r['key']:
                raise PlayError('replay diverged at request %d (%s): got %s, logged %s. The code under --root changed since this session '
                                'started; play it with the original build or start a new session.' % (n, r['req'].get('cmd'), k, r['key']))
        self.replayed = n
        self.st = {'id': p['id'], 'n': n}
        jsave(os.path.join(self.sec, 'engine.json'), self.st)
        self.ready = True

    def call(self, req, record=True, timeout=600):
        self.ensure()
        rep = self._raw(req, timeout)
        self.st['n'] += 1
        if rep.get('fatal'):
            self.st['id'] = None
        jsave(os.path.join(self.sec, 'engine.json'), self.st)
        if record:
            jappend(os.path.join(self.sec, 'reqs.jsonl'), {'req': req, 'key': rkey(req, rep)})
        return rep

    def stop(self):
        if self.local:
            self.local.close()
            self.local = None

    def kill_daemon(self):
        p = self._ping()
        if p:
            try:
                sock_call(self.sock, {'__quit': 1}, 20)
            except Exception:
                pass
        return p


def rkey(req, rep):
    """what a replayed request must reproduce (wall-clock fields left out)"""
    if not rep.get('ok'):
        return 'ERR ' + re.sub(r'\d+ms', '', str(rep.get('error')))
    c = req.get('cmd')
    if c == 'act' and 'incr' in rep:
        return 'act ' + rep['incr'] + ' ' + str(rep['dec'].get('path'))
    if c == 'end':
        return 'end %s' % rep.get('net')
    if c in ('start', 'act'):  # ring host
        return '%s %s | %s' % (c, ' '.join('%d:%s%s' % (d['seat'], d['type'], '' if d['to'] is None else d['to']) for d in rep['hid']['decs']),
                              hashlib.sha1(json.dumps(rep['pub'], sort_keys=True).encode()).hexdigest()[:10])
    if c == 'init':
        return 'init'
    return c


# ---------------------------------------------------------------- session
class Session:
    def __init__(self, name):
        self.name = name
        self.dir = os.path.join(OUT, name)
        self.sec = os.path.join(self.dir, 'SECRET')
        self.pub_path = os.path.join(self.dir, 'public.json')
        self.log_path = os.path.join(OUT, name + '.jsonl')
        self.notes_path = os.path.join(OUT, name + '.notes.jsonl')
        self.pub = None
        self.cfg = None
        self.eng = None
        self._lock = None

    # -- files
    def lock(self):
        os.makedirs(self.dir, exist_ok=True)
        self._lock = open(os.path.join(self.dir, '.lock'), 'w')
        fcntl.flock(self._lock, fcntl.LOCK_EX)

    def load_public(self):
        self.pub = jload(self.pub_path)
        if self.pub is None:
            raise PlayError('no session %r (start one with `new`)' % self.name)
        self.cfg = self.pub['cfg']
        SL.STACK = FORMATS[self.cfg['format']]['depth'] * 100

    def save_public(self):
        jsave(self.pub_path, self.pub)

    def secret(self):  # hidden state: never read by `state`
        return jload(os.path.join(self.sec, 'hidden.json'))

    def save_secret(self, h):
        jsave(os.path.join(self.sec, 'hidden.json'), h)

    def engine(self):
        if self.eng is None:
            self.eng = Engine(self)
        return self.eng

    @property
    def fmt(self):
        return FORMATS[self.cfg['format']]

    # -- session commands
    def create(self, a):
        if os.path.exists(self.pub_path):
            if not a.force:
                raise PlayError('session %r exists (use another --session or --force to overwrite)' % self.name)
            p = Session(self.name)
            p.cfg = jload(self.pub_path)['cfg']
            try:
                Engine(p).kill_daemon()
            except Exception:
                pass
            for f in (self.log_path, self.notes_path):
                if os.path.exists(f):
                    os.remove(f)
            import shutil
            shutil.rmtree(self.sec, ignore_errors=True)
        os.makedirs(self.sec, exist_ok=True)
        root = os.path.abspath(a.root or main_checkout())
        if not os.path.exists(os.path.join(root, 'sim', 'bench', 'ext', 'bridge.js')):
            raise PlayError('--root %s has no sim/bench/ext/bridge.js' % root)
        seed = a.seed if a.seed is not None else random.randrange(1, 1 << 30)
        salt = a.salt if a.salt is not None else random.getrandbits(32)
        fmt = FORMATS[a.format]
        if a.elite_seat and fmt['kind'] != 'hu':
            raise PlayError('--elite-seat is for heads-up formats (6max: every opponent is Elite; use --hero-pos)')
        if a.hero_pos and fmt['kind'] == 'hu':
            raise PlayError('--hero-pos is for 6max (heads-up: --elite-seat)')
        if a.hero_pos and a.hero_pos.upper() not in RING_POS:
            raise PlayError('--hero-pos must be one of %s' % ', '.join(RING_POS))
        self.cfg = {'format': a.format, 'seed': seed, 'elite_seat': a.elite_seat or 'rotate', 'hero_pos': a.hero_pos.upper() if a.hero_pos else 'rotate',
                    'root': root, 'root_rev': git_rev(root), 'caps': a.caps, 'arch': a.arch, 'opps': a.opps, 'created': time.time()}
        SL.STACK = fmt['depth'] * 100
        self.pub = {'cfg': self.cfg, 'hand': None, 'results': [], 'notes': {}}
        jsave(os.path.join(self.sec, 'config.json'), {'salt': salt})
        self.save_secret({'hand': None})
        for f in ('reqs.jsonl',):
            open(os.path.join(self.sec, f), 'w').close()
        jsave(os.path.join(self.sec, 'engine.json'), {'id': None, 'n': 0})
        self.save_public()
        rep = self.engine().call({'cmd': 'init'})
        if not rep.get('ok'):
            raise PlayError('engine init failed: %s' % rep.get('error'))
        if fmt['kind'] == 'ring':
            self.pub['table'] = rep['seats']
        self.save_public()
        with open(os.path.join(OUT, 'CURRENT'), 'w') as f:
            f.write(self.name + '\n')
        self.deal()

    def hand_seed(self, i):
        salt = jload(os.path.join(self.sec, 'config.json'))['salt']
        return SL.hand_seed(mix32(self.cfg['seed'] & 0xffffffff, salt), i)

    def deal(self):
        cur = self.pub['hand']
        if cur and not cur['over']:
            raise PlayError('hand %d is still in progress' % cur['i'])
        i = (cur['i'] + 1) if cur else 1
        hs = self.hand_seed(i)
        if self.fmt['kind'] == 'hu':
            self.hu_deal(i, hs)
        else:
            self.ring_deal(i, hs)

    # ================================================================ heads-up (bridge)
    def hu_deal(self, i, hs):
        es = self.cfg['elite_seat']
        if es == 'rotate':
            e_sb = i % 2 == 0
        elif es == 'random':
            e_sb = random.Random(hs ^ 0x5eed).random() < 0.5
        else:
            e_sb = es == 'sb'
        deck = [r + s for r in SL.RANKS for s in 'cdhs']
        random.Random(hs).shuffle(deck)
        cp = 1 if e_sb else 0  # Slumbot position of Elite (the bridge's client): 1 = SB/button, 0 = BB
        hid = {'hand': i, 'seed': hs, 'elite_hole': deck[0:2], 'board5': deck[4:9], 'decs': [], 't0': time.time()}
        self.pub['hand'] = {'i': i, 'cp': cp, 'elite_pos': 'SB' if e_sb else 'BB', 'pos': 'BB' if e_sb else 'SB', 'hole': deck[2:4],
                            'board': [], 'action': '', 'over': False, 'result': None}
        self.save_secret(hid)
        self.hu_run(hid)

    def hu_run(self, hid):
        """Elite acts until it is the player's turn or the hand is over"""
        cur = self.pub['hand']
        while True:
            p = SL.parse(cur['action'])
            if 'error' in p:
                raise PlayError('internal: bad action string %r: %s' % (cur['action'], p['error']))
            if p['over']:
                return self.hu_finish(hid, p)
            cur['board'] = hid['board5'][:SL.board_len(p['st'])]
            if p['pos'] != cur['cp']:
                self.save_secret(hid)
                self.save_public()
                return
            req = {'cmd': 'act', 'hand': cur['i'], 'seed': hid['seed'], 'client_pos': cur['cp'], 'hole': hid['elite_hole'], 'board': cur['board'], 'action': cur['action']}
            rep = self.engine().call(req)
            if not rep.get('ok'):
                raise PlayError('engine error: %s' % rep.get('error'))
            d = dict(rep['dec'])
            d['incr'] = rep['incr']
            d['at'] = cur['action']
            x = rep.get('x') or {}
            d['probs'] = x.get('probs')
            d['notes_full'] = x.get('notes')
            d['solver'] = x.get('solver')
            d['cls'] = x.get('cls')
            hid['decs'].append(d)
            cur['action'] = hu_append(cur['action'], rep['incr'])

    def hu_act(self, words):
        cur = self.pub['hand']
        p = SL.parse(cur['action'])
        L = SL.legal(p)
        incr = parse_cmd(words, L, 100, hu=True)
        np_ = SL.parse(cur['action'] + incr)
        if 'error' in np_:
            raise PlayError('illegal: %s' % np_['error'])
        cur['action'] = hu_append(cur['action'], incr)
        hid = self.secret()
        self.hu_run(hid)

    def hu_finish(self, hid, p):
        cur = self.pub['hand']
        cp = cur['cp']
        showdown = not p.get('fold')
        board = hid['board5'] if showdown else hid['board5'][:SL.board_len(p['st'])]
        if showdown:
            a, b = SL.best7(hid['elite_hole'] + board), SL.best7(cur['hole'] + board)
            w = 0 if a == b else (p['contrib'][1 - cp] if a > b else -p['contrib'][cp])
        else:
            w = -p['contrib'][cp] if p['folder'] == cp else p['contrib'][1 - cp]
        req = {'cmd': 'end', 'hand': cur['i'], 'seed': hid['seed'], 'client_pos': cp, 'hole': hid['elite_hole'], 'board': board, 'action': cur['action'], 'winnings': w}
        if showdown:
            req['shown'] = cur['hole']
        rep = self.engine().call(req)
        err = None
        if not rep.get('ok'):
            err = 'bridge end: %s' % rep.get('error')
        elif rep['net'] != w:
            err = 'net mismatch: engine %s, script %s' % (rep['net'], w)
        bb = 100.0
        notes = self.pub['notes'].get(str(cur['i']), [])
        rec = {'i': cur['i'], 'session': self.name, 'format': self.cfg['format'], 'depth': self.fmt['depth'], 'seed': hid['seed'], 'client_pos': cp,
               'positions': [cur['elite_pos'], cur['pos']], 'hole': hid['elite_hole'], 'board': board, 'action': cur['action'], 'decs': hid['decs'],
               'winnings': w, 'showdown': showdown, 'slumbot_shown': cur['hole'] if showdown else None, 'api_bot_cards': cur['hole'],
               'player_hole': cur['hole'], 'player_pos': cur['pos'], 'player_net_bb': -w / bb, 'allin': bool(p.get('allin')), 'allin_street': p.get('allin_street'),
               'engine_net': rep.get('net'), 'think_ms': sum(d.get('ms') or 0 for d in hid['decs']), 'maps': sum(1 for d in hid['decs'] if d.get('map')),
               'notes': [n['text'] for n in notes], 'root_rev': self.cfg.get('root_rev'), 't': time.time(), 'secs': round(time.time() - hid.get('t0', time.time()), 1)}
        if err:
            rec['error'] = err
        jappend(self.log_path, rec)
        cur['board'] = board
        cur['over'] = True
        cur['result'] = {'player_net_bb': -w / bb, 'showdown': showdown, 'elite_shown': hid['elite_hole'] if showdown else None,
                         'folder': None if showdown else ('Elite' if p['folder'] == cp else 'You'), 'pot_bb': sum(p['contrib']) / bb, 'error': err,
                         'elite_hand': describe(hid['elite_hole'] + board) if showdown else None, 'your_hand': describe(cur['hole'] + board) if showdown else None}
        self.pub['results'].append({'i': cur['i'], 'player_net_bb': -w / bb, 'player_pos': cur['pos'], 'elite_pos': cur['elite_pos'], 'showdown': showdown, 'error': err})
        self.save_public()
        self.save_secret({'hand': None, 'last': cur['i']})
        self.snapshot()

    def snapshot(self):
        try:
            rep = self.engine().call({'cmd': 'snapshot'}, record=False)
            if rep.get('ok'):
                jsave(os.path.join(self.sec, 'snap.json'), {'hands': len(self.pub['results']), 'time': time.time(), 'snap': rep['snap']})
        except Exception as e:
            sys.stderr.write('(snapshot failed: %s)\n' % e)

    # ================================================================ 6-max (six_host.js)
    def ring_deal(self, i, hs):
        n = self.fmt['n']
        ps = n - 1
        hp = self.cfg['hero_pos']
        off = RING_POS.index(hp) if hp != 'rotate' else (i - 1) % n
        btn = (ps - off) % n
        req = {'cmd': 'start', 'hand': i, 'btn': btn, 'seed': hs}
        last = (self.pub['hand'] or {}).get('view', {}).get('day')
        if last and last['over']:  # a new day: new table, new opponents, $1000 again
            req['newday'] = mix32(hs, 0xda1)
        rep = self.engine().call(req)
        if not rep.get('ok'):
            raise PlayError('engine error: %s' % rep.get('error'))
        hid = {'hand': i, 'seed': hs, 'btn': btn, 'decs': list(rep['hid']['decs']), 't0': time.time()}
        self.pub['hand'] = {'i': i, 'view': rep['pub'], 'over': False, 'result': None}
        self.ring_after(hid, rep)

    def ring_act(self, words):
        cur = self.pub['hand']
        v = cur['view']
        L = v.get('legal')
        if not L:
            raise PlayError('not your turn')
        act = parse_cmd(words, L, 50, hu=False)
        rep = self.engine().call({'cmd': 'act', 'action': act})
        if not rep.get('ok'):
            raise PlayError('engine: %s' % rep.get('error'))
        hid = self.secret()
        hid['decs'] += rep['hid']['decs']
        cur['view'] = rep['pub']
        self.ring_after(hid, rep)

    def ring_after(self, hid, rep):
        cur = self.pub['hand']
        v = rep['pub']
        if not v['done']:
            self.save_secret(hid)
            self.save_public()
            return
        holes = rep['hid']['holes']
        ps = v['pseat']
        net = v['net']
        S6 = [None] * self.fmt['n']
        for x in v['seats']:
            S6[x['seat']] = x
        notes = self.pub['notes'].get(str(cur['i']), [])
        rec = {'i': cur['i'], 'session': self.name, 'format': self.cfg['format'], 'depth': self.fmt['depth'], 'n': v['n'], 'seed': hid['seed'], 'btn': v['btn'],
               'player_seat': ps, 'positions': [s and s['pos'] for s in S6], 'names': [s and s['name'] for s in S6], 'archs': [s and s['arch'] for s in S6],
               'holes': holes, 'board': v['board'], 'actions': v['actions'], 'decs': hid['decs'], 'net_bb': net, 'winnings': [round(x * 50) for x in net],
               'player_hole': v['hole'], 'player_pos': S6[ps]['pos'], 'player_net_bb': net[ps], 'showdown': not v['uncontested'], 'winners': v['winners'],
               'notes': [nn['text'] for nn in notes], 'root_rev': self.cfg.get('root_rev'), 't': time.time(), 'secs': round(time.time() - hid.get('t0', time.time()), 1),
               'think_ms': sum(d.get('ms') or 0 for d in hid['decs'])}
        cur['over'] = True
        cur['result'] = {'player_net_bb': net[ps], 'showdown': not v['uncontested'], 'winners': v['winners']}
        if v.get('day'):
            rec['day'] = v['day']
            self.day_done(cur, v)
        jappend(self.log_path, rec)
        self.pub['results'].append({'i': cur['i'], 'player_net_bb': net[ps], 'player_pos': S6[ps]['pos'], 'showdown': not v['uncontested']})
        self.save_public()
        self.save_secret({'hand': None, 'last': cur['i']})
        self.snapshot()

    def day_done(self, cur, v):
        d = v['day']
        days = self.pub.setdefault('days', [])
        if not days or days[-1]['no'] != d['no']:
            days.append({'no': d['no'], 'first': cur['i']})
        days[-1].update(last=cur['i'], end=d['over'], place=d['place'], left=d['left'], net=round((d['stackBB'] - 20) * 50))

    # ================================================================ dispatch
    def act(self, words):
        cur = self.pub['hand']
        if not cur or cur['over']:
            raise PlayError('no hand in progress (use `next`)')
        if self.fmt['kind'] == 'hu':
            self.hu_act(words)
        else:
            self.ring_act(words)

    def add_note(self, text, hand=None):
        cur = self.pub['hand']
        if not cur:
            raise PlayError('no hand yet')
        i = cur['i']
        where = 'after the hand' if cur['over'] else street_of(self, cur)
        if hand is not None and hand != i:
            if not any(r['i'] == hand for r in self.pub['results']):
                raise PlayError('no finished hand %d' % hand)
            i, where = hand, 'later'
        n = {'hand': i, 'when': where, 'text': text, 't': time.time()}
        self.pub['notes'].setdefault(str(i), []).append(n)
        self.save_public()
        jappend(self.notes_path, dict(n, session=self.name))
        return n


def hu_append(action, incr):
    before = SL.parse(action)
    a = action + incr
    p = SL.parse(a)
    if 'error' in p:
        raise PlayError('illegal action %s after %r: %s' % (incr, action, p['error']))
    if not p['over'] and p['st'] > before['st']:
        a += '/'
    return a


def parse_cmd(words, L, chips_per_bb, hu):
    """player command -> Slumbot incr (hu) or engine action (ring). L = legal: slumbot.legal (hu, chips) or the ring
    host's legal (bb)."""
    if not words:
        raise PlayError('act what? fold | check | call | bet X | raise X | allin')
    w = words[0].lower()
    alias = {'f': 'fold', 'k': 'check', 'x': 'check', 'c': 'call', 'b': 'bet', 'r': 'raise', 'jam': 'allin', 'shove': 'allin', 'all-in': 'allin'}
    w = alias.get(w, w)
    if hu:
        can_check, to_call, can_raise, min_to, max_to = L['can_check'], L['to_call'], L['can_raise'], L['min_to'], L['max_to']
    else:
        can_check, to_call, can_raise = L['check'], round(L['toCall'] * chips_per_bb), L['canRaise']
        min_to, max_to = round(L['minTo'] * chips_per_bb), round(L['maxTo'] * chips_per_bb)
    if w == 'fold':
        if can_check:
            raise PlayError('fold when check is free: use check')
        return 'f' if hu else {'type': 'fold'}
    if w == 'check':
        if not can_check:
            raise PlayError('cannot check: %s bb to call' % fbb(to_call / chips_per_bb))
        return 'k' if hu else {'type': 'check'}
    if w == 'call':
        if can_check:
            raise PlayError('nothing to call: use check')
        return 'c' if hu else {'type': 'call'}
    if w in ('bet', 'raise', 'allin'):
        if not can_raise:
            raise PlayError('no bet/raise possible here (%s)' % ('call or fold' if not can_check else 'check'))
        if w == 'allin':
            to = max_to
        else:
            if len(words) < 2:
                raise PlayError('%s how much? e.g. `act %s %s` (bb, the street total)' % (w, w, fbb(min_to / chips_per_bb)))
            try:
                x = float(words[1].lower().rstrip('bb'))
            except ValueError:
                raise PlayError('bad amount %r' % words[1])
            to = int(round(x * chips_per_bb))
            if to < min_to or to > max_to:
                raise PlayError('%s to %s bb is outside [%s, %s] bb (the amount is the street total you put in)' % (w, fbb(x), fbb(min_to / chips_per_bb), fbb(max_to / chips_per_bb)))
        return ('b%d' % to) if hu else {'type': 'raise', 'to': to}
    raise PlayError('unknown action %r: fold | check | call | bet X | raise X | allin' % words[0])


RANK_NAMES = {'2': 'twos', '3': 'threes', '4': 'fours', '5': 'fives', '6': 'sixes', '7': 'sevens', '8': 'eights', '9': 'nines', 'T': 'tens', 'J': 'jacks', 'Q': 'queens', 'K': 'kings', 'A': 'aces'}
CATS = ['high card', 'pair', 'two pair', 'three of a kind', 'straight', 'flush', 'full house', 'four of a kind', 'straight flush']


def describe(cards):
    s = SL.best7(cards)
    return CATS[s[0]] + ('' if s[0] in (0, 4, 5, 8) else ' (%s)' % RANK_NAMES[SL.RANKS[s[1]]])


def street_of(S, cur):
    if S.fmt['kind'] == 'hu':
        return ['preflop', 'flop', 'turn', 'river'][SL.parse(cur['action'])['st']]
    return cur['view']['street']


# ---------------------------------------------------------------- rendering
def hu_lines(action, cp, depth):
    """per-street action texts of a Slumbot action string, from the player's point of view"""
    names = {cp: 'Elite', 1 - cp: 'You'}
    stack = depth * 100
    lines = [[]]
    s, i = action, 0
    while i < len(s):
        if s[i] == '/':
            i += 1
            continue
        pre = SL.parse(s[:i])  # the state before this token
        if 'error' in pre or pre['over']:
            break
        while len(lines) <= pre['st']:
            lines.append([])
        pos, c, j = pre['pos'], s[i], i + 1
        if c == 'b':
            while j < len(s) and s[j].isdigit():
                j += 1
            to = int(s[i + 1:j])
            allin = pre['contrib'][pos] + to - pre['street'][pos] == stack
            txt = ('bet ' if pre['street_to'] == 0 else 'raise to ') + fbb(to / 100.0)
        elif c == 'c':
            add = pre['street_to'] - pre['street'][pos]
            allin = pre['contrib'][pos] + add == stack
            txt = 'call ' + fbb(add / 100.0)
        else:
            allin = False
            txt = {'k': 'check', 'f': 'fold'}.get(c, c)
        lines[pre['st']].append(names[pos] + ' ' + txt + (' (all-in)' if allin else ''))
        i = j
    post = SL.parse(s)
    if 'error' not in post and not post['over']:
        while len(lines) <= post['st']:
            lines.append([])
    return lines


def board_at(board, k):
    return ' '.join(board[:3]) if k == 1 else (board[k + 1] if len(board) > k + 1 else '?')


def render_hu(S):
    cur = S.pub['hand']
    cfg = S.cfg
    depth = S.fmt['depth']
    res = S.pub['results']
    tot = sum(r['player_net_bb'] for r in res)
    o = []
    o.append('[%s] %s hand %d | You: %s  Elite: %s | session %s%s bb over %d hand%s' % (
        S.name, cfg['format'], cur['i'], 'SB/BTN' if cur['pos'] == 'SB' else 'BB', 'SB/BTN' if cur['elite_pos'] == 'SB' else 'BB',
        '+' if tot >= 0 else '', fbb(tot), len(res), '' if len(res) == 1 else 's'))
    p = SL.parse(cur['action'])
    st_name = ['preflop', 'flop', 'turn', 'river'][p['st']] if not p['over'] else 'over'
    o.append('You: %s   Board: %s%s' % (' '.join(cur['hole']), ' '.join(cur['board']) or '-', '' if p['over'] else '  (%s)' % st_name))
    cp = cur['cp']
    me = 1 - cp
    pot = sum(p['contrib']) / 100.0
    o.append('Pot %s bb | You: %s behind, %s in this street | Elite: %s behind, %s in this street' % (
        fbb(pot), fbb((depth * 100 - p['contrib'][me]) / 100.0), fbb(p['street'][me] / 100.0),
        fbb((depth * 100 - p['contrib'][cp]) / 100.0), fbb(p['street'][cp] / 100.0)))
    lines = hu_lines(cur['action'], cp, depth)
    sb_who = 'Elite' if cp == 1 else 'You'
    bb_who = 'You' if cp == 1 else 'Elite'
    full = cur['board']
    for k, ln in enumerate(lines):
        if k == 0:
            o.append('preflop (%s SB 0.5, %s BB 1): %s' % (sb_who, bb_who, ', '.join(ln) or '-'))
        else:
            o.append('%s [%s]: %s' % (['', 'flop', 'turn', 'river'][k], board_at(full, k), ', '.join(ln) or '-'))
    if cur['over']:
        r = cur['result']
        net = r['player_net_bb']
        if r['showdown']:
            if len(lines) < 4:
                o.append('(all-in: board runs out %s)' % ' '.join(full))
            o.append('SHOWDOWN: Elite shows %s (%s); you %s (%s)' % (' '.join(r['elite_shown']), r['elite_hand'], ' '.join(cur['hole']), r['your_hand']))
        else:
            o.append('%s folded.' % r['folder'])
        o.append('HAND OVER: you %s %s bb (pot %s bb). `next` for the next hand, `review %d` for Elite\'s cards and decisions.' % (
            'won' if net > 0 else 'lost' if net < 0 else 'split,', fbb(abs(net)), fbb(r['pot_bb']), cur['i']))
        if r.get('error'):
            o.append('WARNING: %s' % r['error'])
    else:
        L = SL.legal(p)
        o.append('YOUR MOVE: ' + legal_text(L['can_check'], L['to_call'] / 100.0, L['can_raise'], L['min_to'] / 100.0, L['max_to'] / 100.0, p['street_to'] == 0))
    nn = S.pub['notes'].get(str(cur['i']))
    if nn:
        o.append('notes: ' + ' | '.join(n['text'] for n in nn))
    return '\n'.join(o)


def legal_text(can_check, to_call, can_raise, mn, mx, is_bet):
    parts = []
    if can_check:
        parts.append('check')
    else:
        parts += ['fold', 'call %s' % fbb(to_call)]
    if can_raise:
        if mn >= mx:
            parts.append('allin %s' % fbb(mx))
        else:
            parts.append('%s %s..%s' % ('bet' if is_bet else 'raise (to)', fbb(mn), fbb(mx)))
            parts.append('allin %s' % fbb(mx))
    return ' | '.join(parts)


def render_ring(S):
    cur = S.pub['hand']
    v = cur['view']
    cfg = S.cfg
    res = S.pub['results']
    tot = sum(r['player_net_bb'] for r in res)
    pseat = v['pseat']
    ps = next(k for k, s in enumerate(v['seats']) if s['you'])
    day = v.get('dayNo')
    o = ['[%s] %s hand %d | You: %s | session %s%s bb over %d hand%s' % (S.name, cfg['format'], cur['i'], v['seats'][ps]['pos'], '+' if tot >= 0 else '', fbb(tot),
                                                                         len(res), '' if len(res) == 1 else 's')]
    o.append('You: %s   Board: %s%s   Pot %s bb' % (' '.join(v['hole']), ' '.join(v['board']) or '-', '' if v['done'] else '  (%s)' % v['street'], fbb(v['potBB'])))
    seats = []
    for s in sorted(v['seats'], key=lambda s: RING_POS.index(s['pos']) if s['pos'] in RING_POS else 9):
        tag = 'YOU' if s['you'] else s['name'] if day else '%s(%s)' % (s['name'], s['arch'])
        st = '%s %s: %s' % (s['pos'], tag, fbb(s['stackBB'])) + (' ($%d)' % round(s['stackBB'] * 50) if day else '')
        if s['betBB']:
            st += ' [in %s]' % fbb(s['betBB'])
        if s['folded']:
            st += ' folded'
        elif s['allIn']:
            st += ' ALL-IN'
        seats.append(st)
    o.append('Seats: ' + ' | '.join(seats))
    pos = {s['seat']: ('You' if s['you'] else s['pos'] + ' ' + s['name']) for s in v['seats']}
    lines = [[]]
    hdr = ['preflop']
    for a in v['actions']:
        if 'deal' in a:
            lines.append([])
            hdr.append('%s [%s]' % (['', 'flop', 'turn', 'river'][a['deal']], ' '.join(a['board'][-1:] if a['deal'] > 1 else a['board'])))
            continue
        t = a['type']
        if t in ('sb', 'bb'):
            continue
        txt = {'fold': 'fold', 'check': 'check', 'call': 'call %s' % fbb(a['addBB']), 'bet': 'bet %s' % fbb(a['toBB']), 'raise': 'raise to %s' % fbb(a['toBB'])}.get(t, t)
        if a['allIn'] and t != 'fold':
            txt += ' (all-in)'
        lines[-1].append('%s %s' % (pos[a['seat']], txt))
    for h, ln in zip(hdr, lines):
        if h == 'preflop':
            ln = [x for x in ln if not x.endswith(' fold')] + (['(%d folded)' % sum(1 for x in ln if x.endswith(' fold'))] if any(x.endswith(' fold') for x in ln) else [])
        o.append('%s: %s' % (h, ', '.join(ln) or '-'))
    if v['done']:
        for s in v['seats']:
            if s['shown']:
                o.append('shows: %s %s %s' % (s['pos'], s['name'], ' '.join(s['shown'])))
        w = ', '.join('%s %s %s bb%s' % (pos[x['seat']], 'wins', fbb(x['amountBB']), (' (' + x['hand'] + ')') if x.get('hand') else '') for x in v['winners'])
        net = v['net'][pseat]
        o.append('HAND OVER: %s. You %s %s bb. `next` for the next hand, `review %d` for the bots\' cards and decisions.' % (
            w, 'won' if net > 0 else 'lost' if net < 0 else 'net', fbb(abs(net)), cur['i']))
        if day:
            o[-1] = o[-1].split(' `next`')[0]
            d = v['day']
            if d['over'] == 'busted':
                o.append('DAY %d OVER: you are out of chips and finish %d of 6. (-$1000)' % (d['no'], d['place']))
            elif d['over'] == 'won':
                o.append('DAY %d OVER: YOU WON THE TABLE, every chip is yours: 1st place. (+$%d)' % (d['no'], round(d['stackBB'] * 50) - 1000))
    else:
        L = v['legal']
        o.append('YOUR MOVE: ' + legal_text(L['check'], L['toCall'], L['canRaise'], L['minTo'], L['maxTo'], L['isBet']))
    nn = S.pub['notes'].get(str(cur['i']))
    if nn:
        o.append('notes: ' + ' | '.join(n['text'] for n in nn))
    return '\n'.join(o)


def render(S):
    if not S.pub['hand']:
        return '(no hand)'
    return render_hu(S) if S.fmt['kind'] == 'hu' else render_ring(S)


# ---------------------------------------------------------------- summary / review
def ci(xs):
    n = len(xs)
    if n == 0:
        return None
    m = sum(xs) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1)) if n > 1 else float('nan')
    return {'n': n, 'net': sum(xs), 'bb100': 100 * m, 'ci95': 196 * sd / math.sqrt(n) if n > 1 else float('nan'), 'sd': sd}


def ci_line(name, c):
    if not c:
        return '%s: no hands' % name
    s = '%s: %3d hands, net %+.2f bb, %+.1f bb/100' % (name, c['n'], c['net'], c['bb100'])
    if c['n'] > 1:
        s += ' +/- %.1f (95%% CI [%+.1f, %+.1f]), sd %.1f bb/hand' % (c['ci95'], c['bb100'] - c['ci95'], c['bb100'] + c['ci95'], c['sd'])
    return s


def summary(S, aivat=False):
    res = [r for r in S.pub['results'] if not r.get('error')]
    o = ['session %s: %s, root %s (%s), seed %s, %d hands finished%s' % (S.name, S.cfg['format'], S.cfg['root'], S.cfg.get('root_rev'), S.cfg['seed'], len(S.pub['results']),
                                                                   '' if len(res) == len(S.pub['results']) else ', %d with errors (excluded)' % (len(S.pub['results']) - len(res)))]
    o.append(ci_line('YOU (all)', ci([r['player_net_bb'] for r in res])))
    if S.fmt['kind'] == 'hu':
        for ep in ('BB', 'SB'):
            o.append(ci_line('  Elite in %s (you %s)' % (ep, 'SB' if ep == 'BB' else 'BB'), ci([r['player_net_bb'] for r in res if r['elite_pos'] == ep])))
    else:
        for pp in RING_POS:
            xs = [r['player_net_bb'] for r in res if r['player_pos'] == pp]
            if xs:
                o.append(ci_line('  you in %-3s' % pp, ci(xs)))
    sd = sum(1 for r in res if r['showdown'])
    o.append('showdowns %d of %d' % (sd, len(res)))
    for d in S.pub.get('days', []):
        o.append('day %d: hands %d-%d, %s, place %d of 6, $%+d' % (d['no'], d['first'], d['last'], d['end'] or 'not finished', d['place'], d['net']))
    nn = sum(len(v) for v in S.pub['notes'].values())
    o.append('notes: %d (%s)' % (nn, S.notes_path))
    if aivat:
        if S.cfg['format'] != 'hu200':
            o.append('(--aivat: report.js assumes 200bb heads-up; only hu200)')
        else:
            r = subprocess.run([JSC, 'sim/bench/ext/report.js', '--', S.log_path, 'json=1'], cwd=S.cfg['root'], capture_output=True, text=True, timeout=600)
            try:
                js = json.loads(r.stdout[r.stdout.index('{'):])
                for k, nm in (('raw', 'raw'), ('allinAdjusted', 'all-in adjusted'), ('aivatLite', 'AIVAT-lite (chance)')):
                    c = js.get(k) or {}
                    if c.get('n', 0) > 1:
                        o.append('report.js %s (YOU): %+.1f +/- %.1f bb/100 (n=%d)' % (nm, -c['bb100'], c['ci95'], c['n']))
            except Exception:
                o.append('report.js failed: %s' % (r.stderr or r.stdout)[-400:])
    return '\n'.join(o)


def review(S, n):
    rec = None
    for r in jlines(S.log_path):
        if r['i'] == n:
            rec = r
    if rec is None:
        cur = S.pub['hand']
        if cur and cur['i'] == n and not cur['over']:
            raise PlayError('hand %d is not over: no review until it is (no peeking)' % n)
        raise PlayError('no finished hand %d in %s' % (n, S.log_path))
    if S.fmt.get('day') and not S.pub.get('matchover'):
        raise PlayError('as at a real table, hidden cards stay hidden: `review` opens when the match is over')
    o = []
    if S.fmt['kind'] == 'hu':
        o.append('hand %d (%s): Elite %s holds %s | you %s hold %s | board %s' % (n, rec['format'], rec['positions'][0], ' '.join(rec['hole']), rec['positions'][1],
                                                                                ' '.join(rec['player_hole']), ' '.join(rec['board']) or '-'))
        o.append('action: %s' % (rec['action'] or '-'))
        for k, ln in enumerate(hu_lines(rec['action'], rec['client_pos'], rec['depth'])):
            o.append('  %s: %s' % (['preflop', 'flop', 'turn', 'river'][k], ', '.join(ln) or '-'))
        o.append('Elite decisions:')
        for d in rec['decs']:
            o.append(dec_text(d, d['at']))
        o.append('result: you %+.2f bb%s%s' % (rec['player_net_bb'], ' (showdown)' if rec['showdown'] else '', ('  ERROR ' + rec['error']) if rec.get('error') else ''))
    else:
        ps = rec['player_seat']
        o.append('hand %d (%s), you %s with %s, board %s' % (n, rec['format'], rec['player_pos'], ' '.join(rec['player_hole']), ' '.join(rec['board']) or '-'))
        o.append('holes: ' + ' | '.join('%s %s %s%s' % (rec['positions'][s], 'You' if s == ps else rec['names'][s], ' '.join(rec['holes'][s]),
                                                         '' if s == ps else ' (%s)' % rec['archs'][s]) for s in range(len(rec['positions'])) if rec['positions'][s]))
        o.append('bot decisions:')
        for d in rec['decs']:
            o.append(dec_text(d, '%s %s' % (rec['positions'][d['seat']], rec['names'][d['seat']])))
        o.append('nets (bb): ' + ', '.join('%s %+.2f' % (rec['positions'][s], rec['net_bb'][s]) for s in range(len(rec['positions'])) if rec['positions'][s]))
    if rec.get('notes'):
        o.append('notes at hand end: ' + ' | '.join(rec['notes']))
    later = [x['text'] for x in S.pub['notes'].get(str(n), [])][len(rec.get('notes') or []):]
    if later:
        o.append('notes added later: ' + ' | '.join(later))
    return '\n'.join(o)


def dec_text(d, at):
    st = ['preflop', 'flop', 'turn', 'river'][d.get('street') or 0]
    cpb = 100.0 if 'incr' in d else 50.0  # chips per bb: heads-up bridge decisions carry `incr`
    if 'incr' in d:  # heads-up: bet or raise from the public line
        pp = SL.parse(d['at'])
        facing = 'error' not in pp and pp['street_to'] > pp['street'][pp['pos']]
        verb = {'raise': 'raise to' if facing else 'bet'}.get(d['type'], d['type'])
    else:
        verb = {'raise': 'raise to' if d.get('toCallBB') else 'bet'}.get(d['type'], d['type'])
    act = verb + ('' if d.get('to') in (None, 0) or d['type'] != 'raise' else ' %s' % fbb(d['to'] / cpb))
    s = '  [%s] at %r: %s  (path %s%s%s)' % (st, at, act, d.get('path'), ', %d it' % d['iters'] if d.get('iters') else '', ', map ' + d['map'] if d.get('map') else '')
    if d.get('probs'):
        pr = sorted(d['probs'].items(), key=lambda kv: -kv[1])
        lab = lambda k: re.sub(r'(\d+)$', lambda m: fbb(int(m.group(1)) / cpb) + 'bb', k)
        s += '\n      strategy: ' + ', '.join('%s %.0f%%' % (lab(k), 100 * v) for k, v in pr if v >= 0.005)
    sv = d.get('solver')
    if sv:
        bits = ['hands %s' % sv.get('hands'), 'forced' if sv.get('forced') else None, 'safe' if sv.get('safe') else None]
        if sv.get('p2'):
            bits.append('exploit t=%s gain %s bb' % (sv['p2'].get('t'), sv['p2'].get('gainBB')))
        s += '\n      solver: ' + ', '.join(b for b in bits if b)
    nf = d.get('notes_full') or ([d['notes']] if isinstance(d.get('notes'), str) and d.get('notes') else d.get('notes') if isinstance(d.get('notes'), list) else None)
    if nf:
        s += '\n      notes: ' + '; '.join(nf)[:600]
    return s


# ---------------------------------------------------------------- CLI
def current_name():
    p = os.path.join(OUT, 'CURRENT')
    if os.path.exists(p):
        return open(p).read().strip()
    raise PlayError('no current session: start one with `new`')


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ['_daemon']:
        return daemon_main(argv[1])
    ap = argparse.ArgumentParser(prog='play.py', description='Play Elite one decision at a time (see sim/play/README.md).')
    ap.add_argument('--session', default=None)
    sub = ap.add_subparsers(dest='cmd')
    n = sub.add_parser('new')
    n.add_argument('--format', choices=sorted(FORMATS), default='hu200')
    n.add_argument('--elite-seat', choices=['bb', 'sb', 'random', 'rotate'], default=None, help='heads-up: Elite\'s seat (default rotate = alternate)')
    n.add_argument('--hero-pos', default=None, help='6max: fix your position (BTN SB BB UTG HJ CO); default rotate')
    n.add_argument('--seed', type=int, default=None)
    n.add_argument('--salt', type=int, default=None, help=argparse.SUPPRESS)  # tests only: fixes the secret deal salt
    n.add_argument('--root', default=None, help='code root holding js/ and sim/bench (default: the main checkout)')
    n.add_argument('--caps', type=float, default=1)
    n.add_argument('--arch', default='machine', help='heads-up Elite archetype (bridge default machine)')
    n.add_argument('--opps', default='elite', help='6max opponents: elite (5 Elite bots, app archetypes) or a tier list')
    n.add_argument('--force', action='store_true')
    n.add_argument('--session', dest='session2', default=None)
    sub.add_parser('state')
    a = sub.add_parser('act')
    a.add_argument('words', nargs='+')
    sub.add_parser('next')
    s = sub.add_parser('summary')
    s.add_argument('--aivat', action='store_true')
    r = sub.add_parser('review')
    r.add_argument('n', type=int)
    nt = sub.add_parser('note')
    nt.add_argument('text', nargs='+')
    nt.add_argument('--hand', type=int, default=None, help='attach to an earlier finished hand (default: the current hand)')
    sub.add_parser('list')
    sub.add_parser('stop')
    args = ap.parse_args(argv)
    if not args.cmd:
        ap.print_help()
        return 1
    try:
        os.makedirs(OUT, exist_ok=True)
        if args.cmd == 'list':
            for f in sorted(os.listdir(OUT)):
                pp = os.path.join(OUT, f, 'public.json')
                if os.path.exists(pp):
                    pub = jload(pp)
                    res = pub['results']
                    print('%-20s %-7s %4d hands  you %+.1f bb' % (f, pub['cfg']['format'], len(res), sum(x['player_net_bb'] for x in res)))
            return 0
        name = (getattr(args, 'session2', None) or args.session) if args.cmd == 'new' else (args.session or current_name())
        if args.cmd == 'new' and not name:
            name = time.strftime('s%Y%m%d-%H%M%S')
        if not re.match(r'^[A-Za-z0-9_.-]+$', name):
            raise PlayError('session names: letters, digits, _ . -')
        S = Session(name)
        S.lock()
        if args.cmd == 'new':
            S.create(args)
            print(render(S))
            return 0
        S.load_public()
        if args.cmd != 'stop' and name != (open(os.path.join(OUT, 'CURRENT')).read().strip() if os.path.exists(os.path.join(OUT, 'CURRENT')) else None):
            with open(os.path.join(OUT, 'CURRENT'), 'w') as f:
                f.write(name + '\n')
        if args.cmd == 'state':
            print(render(S))
        elif args.cmd == 'act':
            S.act(args.words)
            print(render(S))
            # PLAY_AUTONEXT=N (arena matches): deal the next hand as soon as one ends, until N hands are finished
            tgt = int(os.environ.get('PLAY_AUTONEXT') or 0)
            while tgt and S.pub['hand']['over']:
                dv = S.pub['hand']['view'].get('day')
                if dv and not dv['over'] and len(S.pub['results']) < int(os.environ.get('PLAY_HARDCAP') or 10 ** 9):
                    S.deal()  # a day is always played out
                    print('\n' + render(S))
                    continue
                if len(S.pub['results']) >= tgt:
                    if dv:
                        S.pub['matchover'] = True
                        S.save_public()
                        for d in S.pub['days']:
                            print('day %d: hands %d-%d, %s, place %d, $%+d' % (d['no'], d['first'], d['last'], d['end'] or 'stopped by the clock', d['place'], d['net']))
                    print('\nMATCH OVER: all %d hands played. Write your report now.' % len(S.pub['results']))
                    break
                S.deal()
                print('\n' + render(S))
        elif args.cmd == 'next':
            S.deal()
            print(render(S))
        elif args.cmd == 'note':
            nn = S.add_note(' '.join(args.text), args.hand)
            print('noted (hand %d, %s): %s' % (nn['hand'], nn['when'], nn['text']))
        elif args.cmd == 'summary':
            print(summary(S, args.aivat))
        elif args.cmd == 'review':
            print(review(S, args.n))
        elif args.cmd == 'stop':
            p = S.engine().kill_daemon()
            print('engine stopped' if p else 'no engine running')
        if S.eng:
            S.eng.stop()
        return 0
    except PlayError as e:
        print('error: %s' % e)
        return 2


if __name__ == '__main__':
    sys.exit(main())
