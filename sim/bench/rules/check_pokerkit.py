"""Replay engine hands (from gen_hands.js) in PokerKit and compare legal actions + payouts.

    sim/bench/.venv/bin/python sim/bench/rules/check_pokerkit.py sim/bench/rules/hands.jsonl [--examples out.json]

Per decision point compares: call amount, whether raising is allowed, min raise-to, max raise-to.
Per hand compares final stacks. Separately (no PokerKit) checks button/blind placement across consecutive hands
against an independent implementation of the TDA dead-button rule.

Seat mapping: PokerKit index 0 = first live seat left of the button (the SB, or the BB when the SB is dead), then
clockwise; heads-up PokerKit puts the BB at index 0 and the button/SB at index 1, which is the same clockwise order.
"""
import json
import sys
import warnings
from collections import Counter, defaultdict

from pokerkit import Automation, Mode, NoLimitTexasHoldem, StandardHighHand

warnings.simplefilter('ignore')

AUTOS = (
    Automation.ANTE_POSTING,
    Automation.BET_COLLECTION,
    Automation.BLIND_OR_STRADDLE_POSTING,
    Automation.HOLE_CARDS_SHOWING_OR_MUCKING,
    Automation.HAND_KILLING,
    Automation.CHIPS_PUSHING,
    Automation.CHIPS_PULLING,
)


def order_of(h):
    n, live = h['n'], set(h['live'])
    return [(h['btn'] + k) % n for k in range(1, n + 1) if (h['btn'] + k) % n in live]


def features(h):
    """Edge-case tags for a hand (used to bucket disagreements)."""
    f = set()
    st = h['startStacks']
    for p in h['posts']:
        if p['type'] in ('sb', 'bb') and p['add'] < (h['sb'] if p['type'] == 'sb' else h['bb']):
            f.add('short_' + p['type'])
    if h['ante']:
        f.add('ante')
        if st[h['bbSeat']] < h['bb'] + h['ante']:
            f.add('bb_cannot_cover_blind_plus_ante')
    if h['sbSeat'] < 0:
        f.add('dead_sb')
    if h['btn'] not in h['live']:
        f.add('dead_button')
    if h['heads']:
        f.add('heads_up')
    if len(h['pots']) > 1:
        f.add('side_pots')
    if any(len(p['winners']) > 1 for p in h['pots']):
        f.add('split_pot')
        if any(len(p['winners']) > 1 and p['amount'] % len(p['winners']) for p in h['pots']):
            f.add('odd_chip')
    return f


def make_state(h, order):
    n = len(order)
    pk = {s: i for i, s in enumerate(order)}
    bbi = pk[h['bbSeat']]
    if n == 2:
        blinds = (h['sb'], h['bb'])  # PokerKit reverses heads-up: index 0 posts the BB, index 1 the SB
        antes = {1: h['ante']} if h['ante'] else 0  # also reversed heads-up -> index 0 (BB) pays
    else:
        blinds = {pk[h['sbSeat']]: h['sb'], bbi: h['bb']} if h['sbSeat'] >= 0 else {bbi: h['bb']}
        antes = {bbi: h['ante']} if h['ante'] else 0
    stacks = [h['startStacks'][s] for s in order]
    return NoLimitTexasHoldem.create_state(AUTOS, False, antes, blinds, h['bb'], stacks, n, mode=Mode.TOURNAMENT)


def replay(h):
    """Returns (list of (kind, detail) disagreements, stats)."""
    order = order_of(h)
    pk = {s: i for i, s in enumerate(order)}
    st = make_state(h, order)
    diffs, stats = [], Counter()
    for r in range(2):
        for s in order:
            st.deal_hole(h['holes'][s][r])
    board = list(h['board5'])
    burns = list(h['burns'])
    decs = list(h['decisions'])
    di = 0
    aborted = False
    while st.status:
        if st.can_burn_card():
            st.burn_card(burns.pop(0))
            continue
        if st.can_deal_board():
            k = 3 if len(board) == 5 else 1
            st.deal_board(''.join(board[:k]))
            del board[:k]
            continue
        if st.actor_index is None:
            # nothing else should be pending (all automations on); bail out defensively
            diffs.append(('pokerkit_stuck', None))
            aborted = True
            break
        actor = order[st.actor_index]
        # engine may ask for "decisions" PokerKit skips: a free check where nobody else can respond
        while di < len(decs) and decs[di]['seat'] != actor and decs[di]['toCall'] == 0 and not decs[di]['canRaise']:
            stats['engine_only_forced_check'] += 1
            di += 1
        if di >= len(decs):
            diffs.append(('action_order', {'pk_actor': actor, 'engine': 'no more decisions', 'di': di}))
            aborted = True
            break
        d = decs[di]
        if d['seat'] != actor:
            diffs.append(('action_order', {'pk_actor': actor, 'engine_seat': d['seat'], 'di': di}))
            aborted = True
            break
        stats['decisions'] += 1
        call = st.checking_or_calling_amount
        can_r = st.can_complete_bet_or_raise_to()
        here = {'di': di, 'seat': actor, 'street': d['street']}
        if call != d['toCall']:
            diffs.append(('call_amount', dict(here, engine=d['toCall'], pk=call)))
        if can_r != d['canRaise']:
            why = None
            if not can_r:
                try:
                    st.verify_completion_betting_or_raising_to()
                except ValueError as e:
                    why = str(e)[:60]
            diffs.append(('can_raise', dict(here, engine=d['canRaise'], pk=can_r, pk_reason=why)))
        elif can_r:
            stats['raise_points'] += 1
            mn, mx = st.min_completion_betting_or_raising_to_amount, st.max_completion_betting_or_raising_to_amount
            if mn != d['minTo']:
                diffs.append(('min_raise_to', dict(here, engine=d['minTo'], pk=mn)))
            if mx != d['maxTo']:
                diffs.append(('max_raise_to', dict(here, engine=d['maxTo'], pk=mx)))
        a = d['act']
        try:
            if a['type'] == 'fold':
                st.fold()
            elif a['type'] in ('check', 'call'):
                st.check_or_call()
            elif not can_r and d['canRaise'] and not d['othersCanCover']:
                # engine allowed a raise nobody can call; the engine returns the excess as uncalled, so in chip
                # terms it was a call - replay it as one so the hand (and its payout) can still be compared
                stats['pointless_raise_replayed_as_call'] += 1
                st.check_or_call()
            else:
                st.complete_bet_or_raise_to(a['to'])
        except ValueError as e:
            diffs.append(('action_rejected', dict(here, act=a, err=str(e)[:80])))
            aborted = True
            break
        di += 1
    while di < len(decs) and decs[di]['toCall'] == 0 and not decs[di]['canRaise']:
        stats['engine_only_forced_check'] += 1
        di += 1
    if not aborted and di < len(decs):
        diffs.append(('action_order', {'engine_extra_decisions': len(decs) - di}))
        aborted = True
    if not aborted:
        eng = [h['finalStacks'][s] for s in order]
        pkst = list(st.stacks)
        if eng != pkst:
            cause = attribute_payout(h, dict(zip(order, pkst))) if not diffs else 'after_action_diff'
            diffs.append(('payout', {'order': order, 'engine': eng, 'pk': pkst, 'cause': cause}))
        stats['payout_compared'] += 1
    return diffs, stats


def settle(h, ante_main, odd_first, merge):
    """Independent pot settlement from the engine's final contributions, under three switchable conventions
    (engine default = ante_main only, since the B1 fix; PokerKit = all True):
      ante_main: the BB ante is dead money in the main pot (PokerKit, and the engine since the B1 fix) vs layered as
                 part of the BB's contribution (the engine before the fix);
      odd_first: the whole odd-chip remainder of a pot goes to the first winner left of the button (PokerKit) vs one
                 chip each to the winners in clockwise order (engine);
      merge:     PokerKit kills hands that win nothing, then merges adjacent pots whose surviving contenders are the
                 same and splits the merged pot once (so odd chips can cancel) vs the engine splitting every pot.
    Returns final stacks by seat."""
    n, btn = h['n'], h['btn']
    c = list(h['contrib'])
    dead = 0
    if ante_main:
        for p in h['posts']:
            if p['type'] == 'ante':
                c[p['seat']] -= p['add']
                dead += p['add']
    live = [s for s in range(n) if not h['folded'][s]]
    won = [0] * n
    if len(live) == 1:
        won[live[0]] = sum(c) + dead
    else:
        board = ''.join(h['board5'])
        sc = {s: StandardHighHand.from_game(''.join(h['holes'][s]), board) for s in live}
        levels = sorted(set(c[s] for s in live))
        prev, pots = 0, []
        for L in levels:
            amt = sum(max(0, min(c[i], L) - min(c[i], prev)) for i in range(n))
            el = [s for s in live if c[s] >= L]
            if amt > 0:
                pots.append([amt, el])
            prev = L
        pots[-1][0] += sum(max(0, c[i] - prev) for i in range(n))
        pots[0][0] += dead
        if merge:
            winners_any = set()
            for amt, el in pots:
                best = max(sc[x] for x in el)
                winners_any |= {x for x in el if sc[x] == best}
            merged = []
            for amt, el in pots:
                el2 = [x for x in el if x in winners_any]
                if merged and merged[-1][1] == el2:
                    merged[-1][0] += amt
                else:
                    merged.append([amt, el2])
            pots = merged
        for amt, el in pots:
            best = max(sc[x] for x in el)
            ws = sorted([x for x in el if sc[x] == best], key=lambda x: (x - btn - 1) % n)
            q, r = divmod(amt, len(ws))
            for k, x in enumerate(ws):
                won[x] += q + ((r if k == 0 else 0) if odd_first else (1 if k < r else 0))
    return [h['startStacks'][i] - h['contrib'][i] + won[i] for i in range(n)]


FLAGS = ('ante_in_main_pot', 'odd_chip_remainder_to_first', 'pot_merge_before_split')


def attribute_payout(h, pk_final_by_seat):
    """Smallest set of PokerKit conventions that turns the engine's settlement into PokerKit's.
    The engine baseline is ante_main=True (B1 fixed); if the engine still layers the ante (old engine), fall back to
    that baseline so old hand files are still attributed."""
    if settle(h, True, False, False) == h['finalStacks']:
        base = 1
    elif settle(h, False, False, False) == h['finalStacks']:
        base = 0
    else:
        return 'model_mismatch'
    combos = sorted(((a, o, m) for a in (0, 1) for o in (0, 1) for m in (0, 1)), key=sum)
    combos = [c for c in combos if c[0] == 1 or base == 0]
    for combo in combos:
        if combo == (base, 0, 0):
            continue
        f = settle(h, *combo)
        if all(f[x] == v for x, v in pk_final_by_seat.items()):
            return '+'.join(FLAGS[i] for i in range(3) if combo[i] and (i or not base)) or 'none'
    return 'unexplained'


def tda_check(hands):
    """Independent TDA dead-button check across consecutive hands of a game. Returns list of (kind, hand)."""
    bad = []
    for i, h in enumerate(hands):
        n, live = h['n'], h['live']
        nxt = lambda f: next((f + k) % n for k in range(1, n + 1) if (f + k) % n in live)
        p = h['prev']
        if p['bb'] < 0:
            continue  # first hand of the game: button drawn at random
        exp_bb = nxt(p['bb'])  # TDA: the BB always moves to the next live player
        if h['bbSeat'] != exp_bb:
            bad.append(('bb_not_next_live', h))
        if len(live) == 2:
            # heads-up: button posts SB, is the other player; nobody takes the BB twice in a row
            other = [s for s in live if s != h['bbSeat']][0]
            if h['btn'] != other or h['sbSeat'] != other:
                bad.append(('heads_up_button_not_sb', h))
            if h['bbSeat'] == p['bb']:
                bad.append(('bb_twice_in_a_row', h))
        else:
            # SB = last hand's BB if still live, else dead SB; button = last hand's SB seat (dead button allowed)
            exp_sb = p['bb'] if p['bb'] in live else -1
            if h['sbSeat'] != exp_sb:
                bad.append(('sb_wrong', h))
            if h['btn'] != p['sb']:
                bad.append(('button_wrong', h))
        # fairness invariant: every live seat strictly between last BB and this BB (clockwise) was dead
    return bad


def root_cause(h, diffs):
    """Classify a hand's first disagreement into a named cause (see rules.md)."""
    kind, det = diffs[0]
    bbst = h['startStacks'][h['bbSeat']]
    if h['ante'] and bbst < h['bb'] + h['ante']:
        return 'short_bb_ante_posting_order(blind-first vs ante-first)'
    if kind == 'payout':
        return 'payout:' + det['cause']
    if kind == 'can_raise' and det['engine'] and det.get('pk_reason', '') and 'no reason' in det['pk_reason']:
        return 'raise_offered_with_no_opponent_able_to_call'
    if bbst < h['bb']:
        if kind == 'action_order' and 'engine_extra_decisions' in det:
            return 'decision_offered_when_already_covering_allin_bb'
        return 'short_bb_full_bb_to_call'
    if kind == 'can_raise' and not det['engine'] and det['street'] == 0:
        return 'pokerkit_preflop_short_allin_reopens_betting'
    return 'other:' + kind


def targeted():
    """PokerKit side of sim/bench/rules/targeted.js (same seats; PokerKit index 0 = SB)."""
    A = AUTOS + (Automation.HOLE_DEALING, Automation.CARD_BURNING, Automation.BOARD_DEALING)
    s = NoLimitTexasHoldem.create_state(A, False, 0, (10, 20), 20, (1000, 1000, 1000, 150, 1000, 190), 6)
    s.complete_bet_or_raise_to(100); s.complete_bet_or_raise_to(150); s.check_or_call()
    s.complete_bet_or_raise_to(190); s.fold(); s.fold(); s.check_or_call()
    print('cumulative-short: Y actor', s.actor_index, 'call', s.checking_or_calling_amount,
          'canRaise', s.can_complete_bet_or_raise_to())
    s = NoLimitTexasHoldem.create_state(A, False, 0, (10, 20), 20, (1000, 1000, 1000, 30), 4)
    s.check_or_call(); s.complete_bet_or_raise_to(30); s.check_or_call(); s.check_or_call()
    print('preflop-short-over-BB: UTG actor', s.actor_index, 'call', s.checking_or_calling_amount,
          'canRaise', s.can_complete_bet_or_raise_to(), 'min', s.min_completion_betting_or_raising_to_amount)
    # ante layering: engine dealt holes [[23,17],[9,45],[50,8]] board [16,40,33,29,2] (card = rank*4+suit)
    R, S = '23456789TJQKA', 'cdhs'
    cs = lambda c: R[c >> 2] + S[c & 3]
    A2 = AUTOS + (Automation.CARD_BURNING,)
    s = NoLimitTexasHoldem.create_state(A2, False, {1: 50}, (25, 50), 50, (1000, 1000, 30), 3)
    for r in range(2):
        for hole in ([23, 17], [9, 45], [50, 8]):
            s.deal_hole(cs(hole[r]))
    s.check_or_call(); s.fold()
    for b in ([16, 40, 33], [29], [2]):
        while s.status and s.actor_index is not None:
            s.check_or_call()
        if s.status and s.can_deal_board():
            s.deal_board(''.join(cs(c) for c in b))
    while s.status and s.actor_index is not None:
        s.check_or_call()
    print('ante-layering: PokerKit final stacks [SB, BB, BTN] =', list(s.stacks))


def main():
    if '--targeted' in sys.argv:
        return targeted()
    path = sys.argv[1]
    ex_out = sys.argv[sys.argv.index('--examples') + 1] if '--examples' in sys.argv else None
    hands = [json.loads(l) for l in open(path)]
    feat = Counter()
    roots, root_ex = Counter(), {}
    points, points_hands = Counter(), defaultdict(set)
    totals = Counter()
    eng = Counter()  # engine-only invariants
    for idx, h in enumerate(hands):
        for x in features(h):
            feat[x] += 1
        feat['n=%d' % len(h['live'])] += 1
        for d in h['decisions']:
            if d['toCall'] > 0 and d['maxOtherBet'] <= d['myBet']:
                eng['fold/call offered while already covering every live bet'] += 1
            if d['canRaise'] and not d['othersCanCover']:
                eng['raise offered though no opponent can call more'] += 1
            if (not d['canRaise'] and d['acted'] and d['stack'] > d['toCall'] and d['othersCanCover']):
                eng['raise refused: short all-in did not reopen (acted player)'] += 1
                if d['currentBet'] - d['betFaced'] > 0 and d['street'] > 0:
                    eng['  ...of which postflop'] += 1
            if d['canRaise'] and d['acted'] and d['currentBet'] - d['betFaced'] < d['lastRaise']:
                eng['raise allowed after own check, facing an under-minimum all-in bet'] += 1
        diffs, stats = replay(h)
        totals.update(stats)
        for kind, det in diffs:
            key = kind + (':' + det['cause'] if kind == 'payout' else '')
            if kind == 'can_raise':
                key += '_engine_' + ('yes' if det['engine'] else 'no')
            points[key] += 1
            points_hands[key].add(idx)
        if diffs:
            r = root_cause(h, diffs)
            roots[r] += 1
            root_ex.setdefault(r, {'line': idx + 1, 'game': h['game'], 'hand': h['hand'], 'first_diff': diffs[0]})
    print('hands', len(hands), '| decisions compared', totals['decisions'], '| raise points compared', totals['raise_points'],
          '| payouts compared', totals['payout_compared'], '| engine-only forced checks skipped', totals['engine_only_forced_check'],
          '| pointless raises replayed as calls', totals['pointless_raise_replayed_as_call'])
    print('coverage:', dict(sorted(feat.items())))
    games = defaultdict(list)
    for h in hands:
        games[h['game']].append(h)
    tda = []
    for g in games.values():
        tda += tda_check(g)
    print('TDA button/blind check: games', len(games), '| hands checked', sum(1 for h in hands if h['prev']['bb'] >= 0),
          '| heads-up hands checked', sum(1 for h in hands if h['prev']['bb'] >= 0 and len(h['live']) == 2),
          '| violations', dict(Counter(k for k, _ in tda)))
    print('engine-only invariants (decision points):', dict(eng))
    print('\nhands with any disagreement:', sum(roots.values()))
    print('ROOT CAUSE (first disagreement per hand):')
    for k, c in roots.most_common():
        print('  %-62s %5d hands   e.g. line %d (game %d hand %d)' % (k, c, root_ex[k]['line'], root_ex[k]['game'], root_ex[k]['hand']))
    print('ALL DISAGREEMENT POINTS:')
    for k, c in points.most_common():
        print('  %-62s %5d points in %5d hands' % (k, c, len(points_hands[k])))
    if ex_out:
        json.dump(root_ex, open(ex_out, 'w'), indent=1, default=str)


if __name__ == '__main__':
    main()
