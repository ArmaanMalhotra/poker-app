#!/usr/bin/env python3
"""sim/play/arena/history.py <out dir> <session>: what the player of a day6 session has seen so far, for a player who takes over the
seat (public information only: own cards, board, actions, cards shown down, own notes)."""
import json, os, sys
d, s = sys.argv[1:3]; R = [json.loads(l) for l in open(os.path.join(d, s + '.jsonl'))]; day = 0
for r in R:
    ps = r['player_seat']; nm = lambda k: 'You' if k == ps else r['names'][k]
    if r['day']['no'] != day: day = r['day']['no']; print('== day %d' % day)
    out = []; f = {a['seat'] for a in r['actions'] if a.get('type') == 'fold'}
    for a in r['actions']:
        if 'deal' in a: out.append('/ ' + ''.join(a['board'][-1:] if a['deal'] > 1 else a['board'])); continue
        if a['type'] in ('sb', 'bb') or (a['type'] == 'fold' and a['street'] == 0 and a['seat'] != ps): continue
        out.append(nm(a['seat']) + ' ' + {'fold': 'f', 'check': 'x', 'call': 'c %g' % a['addBB'], 'bet': 'b %g' % a['toBB'], 'raise': 'r %g' % a['toBB']}[a['type']] + (' all-in' if a['allIn'] else ''))
    if len([x for x in out if x[0] != '/']) == 1 and out[0] == 'You f': print('%d %s %s: You f' % (r['i'], r['player_pos'], ''.join(r['player_hole']))); continue
    sh = ['%s %s' % (nm(k), ''.join(r['holes'][k])) for k in range(len(r['holes'])) if r['showdown'] and k not in f and r['holes'][k] and k != ps and any(w['seat'] == k for w in r['winners'])]
    print('%d %s %s: %s | %s you %+g' % (r['i'], r['player_pos'], ''.join(r['player_hole']), ', '.join(out).replace('/,', '/'), ('winner showed ' + ', '.join(sh) + ' |') if sh else '', r['player_net_bb']), end='')
    print(('  NOTE: ' + ' / '.join(r['notes'])) if r['notes'] else '')
    if r['day']['over']: print('   day over: %s, place %d of 6' % (r['day']['over'], r['day']['place']))
