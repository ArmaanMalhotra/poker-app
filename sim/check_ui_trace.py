"""Analyse a ?humantest browser trace (Chrome --enable-logging stderr) for things a human player would notice:
results shown before the board, chips moving without a visible reason, too-fast pacing, raise labels off-grid."""
import json, re, sys, statistics
rows, raises = [], []
for line in open(sys.argv[1], errors='ignore'):
    m = re.search(r'"TRACE (\{.*\})"', line)
    if m: rows.append(json.loads(m.group(1).replace('\\"', '"')))
    m = re.search(r'"HUMANRAISE label=(.*?) raiseTo=(\d+)(?: min=(\d+))?(?: step=(\d+))?"', line)
    if m: raises.append((m.group(1), int(m.group(2)), int(m.group(3) or 0), int(m.group(4) or 25)))
print(len(rows), 'visible-state changes,', len(raises), 'human raises')
issues = []
pon = poff = None
for line in open(sys.argv[1], errors='ignore'):
    m = re.search(r'PAUSE_ON (\d+)', line); pon = int(m.group(1)) if m else pon
    m = re.search(r'PAUSE_OFF (\d+)', line); poff = int(m.group(1)) if m else poff
def money(x):
    try: return int(x.replace('$', '').replace(',', ''))
    except: return None
think_start = {}; thinks = []; hand_end = {}; hand_start = {}; prev = None
for r in rows:
    nb = len(r['board'].split()) if r['board'] else 0
    if prev and prev['hand'] == r['hand']:
        pb = len(prev['board'].split()) if prev['board'] else 0
        if nb - pb > 1 and not (pb == 0 and nb == 3):
            issues.append(f"hand {r['hand']}: board jumped {pb}->{nb} cards at once")
        # a stack going UP must coincide with a visible result message (or a returned bet / uncalled chips)
        for i in range(5):
            a, b = money(prev['stacks'][i]), money(r['stacks'][i])
            if a is not None and b is not None and b > a and not r['msg'] and not prev['bets'][i]:
                issues.append(f"hand {r['hand']}: seat {i} stack rose {a}->{b} with no result shown")
        if r['msg'] and ('win' in r['msg']) and r['done'] and r['engineBoard'] > nb and 'with' in r['msg']:
            issues.append(f"hand {r['hand']}: showdown result shown before full board ({nb}/{r['engineBoard']})")
    if r['think'] >= 0 and (not prev or prev['think'] != r['think']): think_start[r['hand']] = (r['think'], r['t'])
    if prev and prev['think'] >= 0 and r['think'] != prev['think'] and r['hand'] in think_start:
        thinks.append(r['t'] - think_start[r['hand']][1])
    if r['msg'] and r['hand'] not in hand_end: hand_end[r['hand']] = r['t']
    if r['hand'] not in hand_start: hand_start[r['hand']] = r['t']
    prev = r
gaps = [hand_start[h + 1] - hand_end[h] for h in hand_end if h + 1 in hand_start and hand_start[h + 1] > hand_end[h]]
for lbl, to, mn, step in raises:
    amt = re.search(r'\$([\d,]+)', lbl)
    if amt and int(amt.group(1).replace(',', '')) != to: issues.append(f'raise label {lbl!r} != amount sent {to}')
    if 'All-in' not in lbl and amt and to % step and to != mn: issues.append(f'raise amount off the ${step} grid: {lbl!r} (min-raise allowed)')
if thinks: print('bot think ms: median %d, p10 %d, p90 %d, max %d (n=%d)' % (statistics.median(thinks), sorted(thinks)[len(thinks)//10], sorted(thinks)[9*len(thinks)//10], max(thinks), len(thinks)))
if gaps: print('result-shown -> next hand ms: median %d, min %d (n=%d)' % (statistics.median(gaps), min(gaps), len(gaps)))
if pon and poff:
    moved = [r for r in rows if pon + 700 < r['t'] < poff and r['think'] < 0]
    # only the human's own turn may change things while paused (it can still act)
    moved = [r for r in moved if not r['myTurn']]
    print('pause window %d ms, state changes during pause: %d' % (poff - pon, len(moved)))
    if len(moved) > 1: issues.append('table kept moving while paused (%d changes)' % len(moved))
print('ISSUES (%d):' % len(issues)); [print(' -', x) for x in issues[:40]]
