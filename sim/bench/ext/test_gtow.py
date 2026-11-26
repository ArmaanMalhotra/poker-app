#!/usr/bin/env python3
"""Offline tests for the GTO Wizard adapter (no network, no jsc): python3 sim/bench/ext/test_gtow.py
  1. action_history -> Slumbot action string (min-raises, all-ins with 0/1/3 trailing '_', river round-end, blinds prefix)
  2. read_state on synthetic GameServiceResponses: seats (both positions, player order), stacks, cards, inconsistencies
  3. check_legal: legal_actions / raise_range vs Slumbot rules
  4. information rule: play_hand with a recording bridge; GTO Wizard's cards never reach the bridge except at a showdown
  5. a fake-server hand loop with a check/call bridge (both seats, every hand's net checked)"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gtow as G
import slumbot as SL

P = F = 0


def ok(c, msg):
    global P, F
    if c: P += 1
    else: F += 1; print('FAIL:', msg)


def eq(a, b, msg):
    ok(a == b, '%s (got %r, want %r)' % (msg, a, b))


def raises(fn, msg):
    try:
        fn()
    except G.ProtoError:
        ok(True, msg); return
    ok(False, msg + ' (no error)')


# ---- 1. action strings
T = G.to_action
eq(T([])[0], '', 'empty')
eq(T(['b200', 'b300', 'b400', 'b500', 'c', '_', 'k', 'b100', 'b200', 'c', '_'])[0], 'b200b300b400b500c/kb100b200c/', 'min-raise wars, street ends')
eq(T(['c', 'k', '_', 'k', 'k', '_', 'k', 'k', '_', 'k', 'k'])[0], 'ck/kk/kk/kk', 'limp check-down')
eq(T(['c', 'k', '_', 'k', 'k', '_', 'k', 'k', '_', 'k', 'k', '_'])[0], 'ck/kk/kk/kk', 'trailing round-end at the river dropped')
for tail in ([], ['_'], ['_', '_', '_']):
    a, p = T(['b20000', 'c'] + tail)
    eq((a, p['over'], p.get('allin'), p['contrib']), ('b20000c', True, True, [20000, 20000]), 'preflop all-in + %d _' % len(tail))
a, p = T(['b250', 'c', '_', 'b500', 'b19750', 'c', '_'])
eq((a, p['allin_street']), ('b250c/b500b19750c', 1), 'flop all-in, one trailing _')
eq(T(['b50', 'b100', 'b300', 'c', '_'])[0], 'b300c/', 'explicit blind posts stripped')
eq(T(['B300', 'C', '_', 'K'])[0], 'b300c/k', 'upper case')
eq(T(['b300.0', 'f'])[0], 'b300f', 'float chips')
eq(T(['b200', 'f'])[1]['folder'], 0, 'BB folds')
raises(lambda: T(['b150']), 'raise below min')
raises(lambda: T(['b200', 'k']), 'check facing a bet')
raises(lambda: T(['x']), 'unknown token')
raises(lambda: T(['b250.5']), 'fractional')
eq(G.cards('AhKd'), ['Ah', 'Kd'], 'cards plain'); eq(G.cards('Ah Kd'), ['Ah', 'Kd'], 'cards space')
eq(G.cards('ah,kD'), ['Ah', 'Kd'], 'cards case'); eq(G.cards('10h9s'), ['Th', '9s'], 'cards 10')
eq(G.cards(None), [], 'no cards'); eq(G.cards(''), [], 'empty cards')
raises(lambda: G.cards('AhXd'), 'bad card'); raises(lambda: G.cards('AhAh'), 'dup card')
eq(G.incr_to_req('b740'), {'action': 'b', 'amount': 740}, 'bet req'); eq(G.incr_to_req('k'), {'action': 'k'}, 'check req')


# ---- 2. read_state
def resp(hist, me_pos, board='', hole='AsKs', bot=None, over=False, to_act=None, stacks=None, win=None, folded=False,
         legal=None, rr=None, order=0, names=('user', 'gto_wizard')):
    a, p = T(hist)
    cp = 1 if me_pos in ('SB', 'BTN') else 0
    st = stacks or ([G.STACK - p['contrib'][cp], G.STACK - p['contrib'][1 - cp]] if not p['over'] else [G.STACK, G.STACK])
    me = {'name': names[0], 'stack': st[0], 'position': me_pos, 'hole_cards': hole}
    gw = {'name': names[1], 'stack': st[1], 'position': {'SB': 'BB', 'BTN': 'BB', 'BB': 'SB'}[me_pos], 'hole_cards': bot}
    if to_act is None and not over:
        to_act = 'user' if p['pos'] == cp else 'gto_wizard'
    return {'hand_id': 7, 'game_state': {'street': 'preflop', 'board_cards': board, 'is_hand_over': over, 'player_to_act': to_act,
            'players': [me, gw] if order == 0 else [gw, me], 'legal_actions': legal or [], 'raise_range': rr,
            'action_history': hist, 'has_gto_wizard_folded': folded, 'winnings': win, 'aivat_score': None}}


R = G.read_state
s = R(resp([], 'SB'))
eq((s['cp'], s['hole'], s['board'], s['action']), (1, ['As', 'Ks'], [], ''), 'Elite SB first to act')
s = R(resp(['b250'], 'BB', order=1))
eq((s['cp'], s['p']['pos']), (0, 0), 'Elite BB facing open, players reversed')
s = R(resp(['b250'], 'BB', names=('Elite-bot', 'GTO Wizard')))
eq(s['cp'], 0, 'display names')
s = R(resp(['b250', 'c', '_'], 'BB', board='Kh8d4c'))
eq((s['cp'], s['board']), (0, ['Kh', '8d', '4c']), 'BB first on the flop')
raises(lambda: R(resp(['b250', 'c', '_'], 'BB', board='Kh8d')), 'board short for the flop')
raises(lambda: R(resp(['b250'], 'BB', to_act='gto_wizard')), 'player_to_act disagrees with history')
raises(lambda: R(resp(['b250'], 'BB', stacks=[19900, 19850])), 'stack convention mismatch (bX not cumulative incl. blind)')
raises(lambda: R(resp(['b250'], 'SB', to_act='user')), 'position says SB but player_to_act=user after an SB open')
s = R(resp(['b20000', 'c', '_', '_', '_'], 'BB', board='Kh8d4c2s9h', bot='7c2d', over=True, win=20000.0))
eq((s['over'], s['bot_cards'], s['action'], s['winnings']), (True, ['7c', '2d'], 'b20000c', 20000.0), 'all-in showdown')
raises(lambda: R(resp(['b20000', 'c'], 'BB', board='Kh8d4c', bot='7c2d', over=True, win=1.0)), 'showdown without 5 cards')
s = R(resp(['f'], 'BB', bot='7c2d', over=True, win=50.0, folded=True))
eq((s['cp'], s['p']['fold'], s['bot_cards']), (0, True, ['7c', '2d']), 'GTOW SB folds first (cards leaked, kept for eval only)')
raises(lambda: R(resp(['f'], 'BB', over=True, win=50.0, folded=False)), 'fold attribution disagrees with seats')
raises(lambda: R(resp(['b250'], 'BB', names=('a', 'b'))), 'cannot tell who is who')

# ---- 3. check_legal
s = R(resp([], 'SB', legal=['f', 'c', 'b'], rr={'min': 200, 'max': 20000}))
eq(G.check_legal(s)[0], [], 'SB open: f/c/b [200,20000]')
s = R(resp([], 'SB', legal=['f', 'c', 'b'], rr={'min': 150, 'max': 19950}))
ok(G.check_legal(s)[0], 'raise_range in another convention is flagged')
s = R(resp(['b200', 'b300', 'b400'], 'BB', legal=['f', 'c', 'b'], rr={'min': 500, 'max': 20000}))
eq(G.check_legal(s)[0], [], 'min-raise chain')
s = R(resp(['b250', 'b20000'], 'SB', legal=['f', 'c']))
eq(G.check_legal(s)[0], [], 'facing all-in: no raise')
s = R(resp(['b250', 'c', '_'], 'BB', board='Kh8d4c', legal=['k', 'b'], rr={'min': 100, 'max': 19750}))
eq(G.check_legal(s)[0], [], 'flop lead [100,19750]')


# ---- 4/5. play_hand with stand-in bridges
class RecBridge:
    """check/call bridge that records every request (no jsc)"""
    def __init__(self): self.reqs = []; self.cur = None
    def call(self, req, timeout=0):
        self.reqs.append(req)
        p = SL.parse(req['action'])
        if req['cmd'] == 'act':
            L = SL.legal(p); return {'ok': True, 'incr': 'k' if L['can_check'] else 'c', 'dec': {'ms': 0}}
        if p.get('fold'):
            net = -p['contrib'][req['client_pos']] if p['folder'] == req['client_pos'] else p['contrib'][1 - req['client_pos']]
        else:
            a = SL.best7(req['hole'] + req['board']); b = SL.best7(req['shown'] + req['board'])
            net = 0 if a == b else (p['contrib'][1 - req['client_pos']] if a > b else -p['contrib'][req['client_pos']])
        return {'ok': True, 'net': net, 'parseNet': None}


srv = G.Fake(11); br = RecBridge(); seats = {0: 0, 1: 0}; folds = sd = errs = allins = 0
for i in range(1, 801):
    br.reqs = []
    rec, hid = G.play_hand(srv, br, i, 1)
    if 'error' in rec:
        errs += 1; print('hand', i, rec['error']); continue
    seats[rec['client_pos']] += 1; allins += bool(rec['allin'])
    p = SL.parse(rec['action'])
    for q in br.reqs:
        if q['cmd'] == 'act':
            ok('shown' not in q, 'act request carries no opponent cards')
    end = br.reqs[-1]
    if p.get('fold'):
        folds += 1
        ok(end.get('shown') is None, 'hand %d fold: no cards to the bridge' % i)
        ok(rec['api_bot_cards'] is not None, 'hand %d fold: leaked cards kept for eval' % i)
    else:
        sd += 1
        eq(end.get('shown'), rec['api_bot_cards'], 'hand %d showdown: shown cards to the bridge' % i)
eq(errs, 0, 'fake-server hands without errors')
ok(seats[0] > 300 and seats[1] > 300, 'both seats played %r' % seats)
ok(folds > 50 and sd > 50 and allins > 0, 'folds %d showdowns %d all-ins %d' % (folds, sd, allins))
print('gtow adapter tests: %d passed, %d failed' % (P, F))
sys.exit(1 if F else 0)
