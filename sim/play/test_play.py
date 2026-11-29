#!/usr/bin/env python3
"""Tests for sim/play (python3 sim/play/test_play.py [--hands 50] [--ring 12] [--root <code root>] [--only hu,hu100,ring]).

  hu     scripted heads-up hu200 session through the CLI (the real daemon), --hands hands, Elite's seat random,
         the engine daemon stopped twice mid-session (forces the replay path, mid-hand and between hands). Checks:
         every hand logged without error, engine net = script net, chips zero-sum; no Elite card ever printed while a
         hand is in progress; the bridge never received the player's cards except as `shown` at a showdown; review
         refuses an unfinished hand.
  parity Elite's decisions in that session vs a fresh stock sim/bench/ext/bridge.js process (the GTO Wizard client's
         code path, one continuous process, no daemon, no replays) fed the same hands: every decision identical.
  hu100  a few hu100 hands (patched protocol stack) + the same bridge parity check at 100bb.
  ring   scripted 6max20 session (--ring hands), daemon stopped once mid-session; nets zero-sum, no hidden card printed
         mid-hand; decisions identical to a fresh continuous six_host.js process.
Runs in a scratch PLAY_OUT directory (never touches sim/play/out)."""
import argparse, json, os, random, re, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'sim', 'bench', 'ext'))
import slumbot as SL

PLAY = os.path.join(HERE, 'play.py')
FAILS = []


def check(cond, msg):
    if not cond:
        FAILS.append(msg)
        print('FAIL: ' + msg)
    return cond


def cli(env, *args):
    r = subprocess.run([sys.executable, PLAY] + list(args), capture_output=True, text=True, env=env, timeout=900)
    if r.returncode != 0:
        raise RuntimeError('play.py %s failed: %s %s' % (' '.join(args), r.stdout[-800:], r.stderr[-800:]))
    return r.stdout


def jl(path):
    return [json.loads(l) for l in open(path) if l.strip()] if os.path.exists(path) else []


def hu_policy(rng, action, stack):
    p = SL.parse(action)
    L = SL.legal(p)
    pot = sum(p['contrib'])
    x = rng.random()
    if L['can_check']:
        if x < 0.62 or not L['can_raise']:
            return ['check']
        if x < 0.96:
            to = p['street_to'] + int(pot * rng.choice([0.33, 0.5, 0.75, 1.0, 1.5]))
            to = max(L['min_to'], min(L['max_to'], to))
            return ['bet', '%g' % (to / 100.0)]
        return ['allin']
    if x < 0.2:
        return ['fold']
    if x < 0.8 or not L['can_raise']:
        return ['call']
    if x < 0.97:
        to = max(L['min_to'], min(L['max_to'], int(p['street_to'] * rng.choice([2.5, 3, 4]))))
        return ['raise', '%g' % (to / 100.0)]
    return ['allin']


def ring_policy(rng, L):
    x = rng.random()
    if L['check']:
        if x < 0.65 or not L['canRaise']:
            return ['check']
        return ['bet', '%g' % min(L['maxTo'], max(L['minTo'], round(L['minTo'] * rng.choice([1, 1.5, 2]), 2)))]
    if x < 0.45:
        return ['fold']
    if x < 0.9 or not L['canRaise']:
        return ['call']
    return ['allin'] if x > 0.97 else ['raise', '%g' % L['minTo']]


def secret_cards_hu(sdir):
    h = json.load(open(os.path.join(sdir, 'SECRET', 'hidden.json')))
    return h.get('elite_hole')


def play_hu(env, out, name, fmt, hands, seat, seed, stops):
    depth = {'hu200': 200, 'hu100': 100}[fmt]
    SL.STACK = depth * 100
    rng = random.Random(seed)
    cli(env, 'new', '--format', fmt, '--elite-seat', seat, '--seed', str(seed), '--salt', str(seed * 7 + 1), '--session', name, '--root', ROOT)
    sdir = os.path.join(out, name)
    nleak = ndec = 0
    t0 = time.time()
    worst = 0.0
    for i in range(1, hands + 1):
        if i > 1:
            o = cli(env, 'next')
        else:
            o = cli(env, 'state')
        steps = 0
        while True:
            pub = json.load(open(os.path.join(sdir, 'public.json')))
            cur = pub['hand']
            if cur['over']:
                break
            eh = secret_cards_hu(sdir)  # the test peeks; the CLI output must not contain these
            if any(c in o for c in eh):
                nleak += 1
            if i in stops and steps == 1:
                cli(env, 'stop')  # mid-hand: the next act must rebuild the engine by replay
            if i == 2 and steps == 0:
                r = subprocess.run([sys.executable, PLAY, 'review', str(i)], capture_output=True, text=True, env=env)
                check('not over' in r.stdout, 'review of an unfinished hand must refuse: %r' % r.stdout[:200])
            w = hu_policy(rng, cur['action'], depth * 100)
            ta = time.time()
            o = cli(env, 'act', *w)
            worst = max(worst, time.time() - ta)
            steps += 1
        if i in stops and i + 1 <= hands:
            cli(env, 'stop')  # between hands
        if i == 3:
            cli(env, 'note', 'test note on hand 3')
    recs = jl(os.path.join(out, name + '.jsonl'))
    check(len(recs) == hands, '%s: %d hands logged, want %d' % (name, len(recs), hands))
    for r in recs:
        check(not r.get('error'), '%s hand %d error %s' % (name, r['i'], r.get('error')))
        check(r['engine_net'] == r['winnings'], '%s hand %d engine net %s vs script %s' % (name, r['i'], r['engine_net'], r['winnings']))
        check(abs(r['player_net_bb'] + r['winnings'] / 100.0) < 1e-9, 'player net = -Elite net')
        ndec += len(r['decs'])
    check(nleak == 0, '%s: Elite cards printed mid-hand %d times' % (name, nleak))
    # information rule: the bridge never got the player's cards except `shown` at a showdown
    reqs = jl(os.path.join(sdir, 'SECRET', 'reqs.jsonl'))
    byhand = {r['i']: r for r in recs}
    bad = 0
    for q in reqs:
        req = q['req']
        if req.get('cmd') not in ('act', 'end'):
            continue
        r = byhand[req['hand']]
        txt = json.dumps({k: v for k, v in req.items() if k != 'shown'})
        if any(c in txt for c in r['player_hole']):
            bad += 1
        if 'shown' in req and not r['showdown']:
            bad += 1
    check(bad == 0, '%s: player cards reached the bridge outside a showdown (%d)' % (name, bad))
    notes = jl(os.path.join(out, name + '.notes.jsonl'))
    check(any(n['hand'] == 3 for n in notes) if hands >= 3 else True, 'note recorded')
    s = cli(env, 'summary')
    check('YOU (all)' in s, 'summary prints')
    rv = cli(env, 'review', '1')
    check('Elite decisions' in rv or 'holds' in rv, 'review prints')
    print('%s: %d hands, %d Elite decisions, %.0f s, slowest act %.1f s, player %+.1f bb' % (
        name, len(recs), ndec, time.time() - t0, worst, sum(r['player_net_bb'] for r in recs)))
    return recs


def bridge_parity(recs, seed, fmt):
    """feed the logged hands to a fresh stock bridge.js (continuous, as gtow.py / slumbot.py run it)"""
    depth = {'hu200': 200, 'hu100': 100}[fmt]
    SL.STACK = depth * 100
    if fmt == 'hu200':
        cmd = [SL.JSC, 'sim/bench/ext/bridge.js', '--', 'arch=machine', 'caps=1', 'det=1', 'seed=%d' % seed]
    else:  # the stock bridge is 200bb only: use the play host's patched copy (bridge.js source, protocol STACK replaced)
        cmd = [SL.JSC, os.path.join(HERE, 'hu_host.js'), '--', 'stack=%d' % (depth * 100), 'arch=machine', 'caps=1', 'det=1', 'seed=%d' % seed]
    errp = tempfile.mktemp(suffix='.err')
    from play import Proc
    B = Proc(cmd, ROOT, errp)
    assert B.call({'cmd': 'init'})['ok']
    same = diff = 0
    for r in recs:
        base = {'hand': r['i'], 'seed': r['seed'], 'client_pos': r['client_pos'], 'hole': r['hole']}
        for d in r['decs']:
            p = SL.parse(d['at'])
            rep = B.call(dict(base, cmd='act', board=r['board'][:SL.board_len(p['st'])], action=d['at']))
            if rep.get('ok') and rep['incr'] == d['incr'] and rep['dec']['path'] == d['path'] and rep['dec'].get('iters') == d.get('iters'):
                same += 1
            else:
                diff += 1
                if diff <= 5:
                    print('  parity diff hand %d at %r: bridge %s, play %s' % (r['i'], d['at'], rep.get('incr', rep.get('error')), d['incr']))
        end = dict(base, cmd='end', board=r['board'], action=r['action'], winnings=r['winnings'])
        if r['showdown']:
            end['shown'] = r['slumbot_shown']
        rep = B.call(end)
        check(rep.get('ok') and rep['net'] == r['winnings'], 'parity end hand %d: %s' % (r['i'], rep))
    B.close()
    check(diff == 0 and same > 0, '%s bridge parity: %d identical, %d different' % (fmt, same, diff))
    print('%s bridge parity: %d / %d Elite decisions identical to a fresh continuous bridge.js' % (fmt, same, same + diff))


def play_ring(env, out, name, hands, seed, stop_at):
    rng = random.Random(seed)
    cli(env, 'new', '--format', '6max20', '--seed', str(seed), '--salt', str(seed * 3 + 2), '--session', name, '--root', ROOT)
    sdir = os.path.join(out, name)
    t0 = time.time()
    worst = 0.0
    nleak = 0
    o = cli(env, 'state')
    for i in range(1, hands + 1):
        if i > 1:
            o = cli(env, 'next')
        steps = 0
        while True:
            pub = json.load(open(os.path.join(sdir, 'public.json')))
            cur = pub['hand']
            if cur['over']:
                break
            if i == stop_at and steps == 0:
                cli(env, 'stop')
            # the bots' cards: from the engine request log replies? not stored; use the hand record later. Here: the state
            # text must not show any card except the player's two and the board
            shown = set(re.findall(r'\b[2-9TJQKA][cdhs]\b', o))
            allowed = set(cur['view']['hole']) | set(cur['view']['board'])
            if shown - allowed:
                nleak += 1
            ta = time.time()
            o = cli(env, 'act', *ring_policy(rng, cur['view']['legal']))
            worst = max(worst, time.time() - ta)
            steps += 1
    recs = jl(os.path.join(out, name + '.jsonl'))
    check(len(recs) == hands, '%s: %d hands logged, want %d' % (name, len(recs), hands))
    for r in recs:
        check(abs(sum(r['winnings'])) == 0, '%s hand %d nets not zero-sum %s' % (name, r['i'], r['winnings']))
    check(nleak == 0, '%s: hidden cards printed mid-hand %d times' % (name, nleak))
    check('YOU (all)' in cli(env, 'summary'), 'ring summary')
    check('bot decisions' in cli(env, 'review', '1'), 'ring review')
    ndec = sum(len(r['decs']) for r in recs)
    print('%s: %d hands, %d bot decisions, %.0f s, slowest act %.1f s, player %+.1f bb' % (name, len(recs), ndec, time.time() - t0, worst,
                                                                                          sum(r['player_net_bb'] for r in recs)))
    return recs


def ring_parity(recs, seed):
    """the same hands through one fresh continuous six_host.js process: every bot decision identical"""
    from play import Proc
    cmd = [SL.JSC, os.path.join(HERE, 'six_host.js'), '--', 'n=6', 'depth=20', 'seed=%d' % seed, 'caps=1', 'pseat=5', 'opps=elite']
    B = Proc(cmd, ROOT, tempfile.mktemp(suffix='.err'))
    assert B.call({'cmd': 'init'})['ok']
    same = diff = 0
    for r in recs:
        rep = B.call({'cmd': 'start', 'hand': r['i'], 'btn': r['btn'], 'seed': r['seed']})
        got = list(rep['hid']['decs'])
        mine = [a for a in r['actions'] if 'seat' in a and a['seat'] == r['player_seat'] and a['type'] in ('fold', 'check', 'call', 'bet', 'raise')]
        for a in mine:
            act = {'type': a['type'] if a['type'] in ('fold', 'check', 'call') else 'raise'}
            if act['type'] == 'raise':
                act['to'] = round(a['toBB'] * 50)
            rep = B.call({'cmd': 'act', 'action': act})
            if not rep.get('ok'):
                print('  ring parity: act failed hand %d: %s' % (r['i'], rep.get('error')))
                diff += 1
                break
            got += rep['hid']['decs']
        k = lambda d: (d['seat'], d['type'], d['to'], d['path'], d['iters'])
        a, b = [k(d) for d in got], [k(d) for d in r['decs']]
        if a == b and rep['pub']['net'] == r['net_bb']:
            same += len(a)
        else:
            diff += 1
            print('  ring parity diff hand %d' % r['i'])
    B.close()
    check(diff == 0 and same > 0, 'ring parity: %d identical, %d hands different' % (same, diff))
    print('6max20 parity: %d / %d bot decisions identical to a fresh continuous six_host.js' % (same, sum(len(r['decs']) for r in recs)))


def main():
    global ROOT
    ap = argparse.ArgumentParser()
    ap.add_argument('--hands', type=int, default=50)
    ap.add_argument('--ring', type=int, default=12)
    ap.add_argument('--root', default=REPO)
    ap.add_argument('--only', default='hu,hu100,ring')
    a = ap.parse_args()
    ROOT = os.path.abspath(a.root)
    sys.path.insert(0, HERE)
    out = tempfile.mkdtemp(prefix='playtest-', dir=os.environ.get('TMPDIR'))
    env = dict(os.environ, PLAY_OUT=out)
    only = a.only.split(',')
    try:
        if 'hu' in only:
            recs = play_hu(env, out, 'hu', 'hu200', a.hands, 'random', 11, stops={7, 23})
            bridge_parity(recs, 11, 'hu200')
            r = subprocess.run([SL.JSC, 'sim/bench/ext/report.js', '--', os.path.join(out, 'hu.jsonl')], cwd=ROOT, capture_output=True, text=True)
            check('replay problems 0' in r.stdout, 'report.js reads the log: ' + r.stdout[-300:])
            print('report.js on the log: ' + ' / '.join(l.strip() for l in r.stdout.splitlines()[:2]))
        if 'hu100' in only:
            recs = play_hu(env, out, 'h100', 'hu100', 6, 'bb', 5, stops={3})
            bridge_parity(recs, 5, 'hu100')
        if 'ring' in only:
            recs = play_ring(env, out, 'ring', a.ring, 4, stop_at=3)
            ring_parity(recs, 4)
    finally:
        for nm in ('hu', 'h100', 'ring'):
            if os.path.exists(os.path.join(out, nm, 'public.json')):
                subprocess.run([sys.executable, PLAY, '--session', nm, 'stop'], env=env, capture_output=True)
    print('scratch dir %s' % out)
    print('ALL PASS' if not FAILS else '%d FAILURES' % len(FAILS))
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
