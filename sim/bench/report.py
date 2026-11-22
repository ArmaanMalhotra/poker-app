#!/usr/bin/env python3
"""Markdown results table from sim/bench/dup.js JSON lines: python3 sim/bench/report.py sim/bench/out/results.jsonl"""
import json, sys

rows = []
for line in open(sys.argv[1]):
    line = line.strip()
    if line.startswith('{'):
        rows.append(json.loads(line))

def key(r):
    o = r['opp']
    grp = 0 if o.startswith('lbr') else 1 if o in ('advanced', 'intermediate', 'beginner', 'elite') else 2
    return (r['n'], r['depth'], grp, o)

def ci(d):
    return f"{d['mean']:+.1f} ± {d['half']:.1f}"

print('| table | depth | opponent | deals | Elite seat-hands | raw duplicate bb/100 | dup + all-in EV | dup + AIVAT-lite | naive (no dup) | CI width vs raw | hands/s |')
print('|---|---|---|---|---|---|---|---|---|---|---|')
for r in sorted(rows, key=key):
    raw, aiv = r['dup'], r['dupAivat']
    red = aiv['half'] / raw['half'] if raw['half'] else float('nan')
    print(f"| {'HU' if r['n'] == 2 else str(r['n']) + '-max'} | {r['depth']}bb | {r['opp']} | {r['deals']} | {r['seatHands']} | {ci(raw)} | {ci(r['dupAllin'])} | **{ci(aiv)}** | {ci(r['naive'])} | {red:.2f} | {r['handsPerSec']:.1f} |")

tot_h = sum(r['tableHands'] for r in rows)
tot_s = sum(r['secs'] for r in rows)
print()
print(f"Total: {tot_h} table hands in {tot_s/60:.0f} process-minutes ({tot_h/tot_s:.2f} hands/s per process on average).")
sol = sum(r['solves'] for r in rows); hit = sum(r['solvesHitBudget'] for r in rows)
if sol:
    print(f"Elite postflop solves: {sol}, of which {100*hit/sol:.0f}% stopped on the wall-clock budget before reaching their iteration target.")
for r in sorted(rows, key=key):
    if r.get('oppDiag'):
        d = r['oppDiag']
        if 'tilter.hands' in d:
            print(f"- {r['opp']} {r['n']}-handed {r['depth']}bb: tilted in {d['tilter.handsTilted']}/{d['tilter.hands']} of its hands, {d['tilter.episodes']} episodes")
        if 'lbr.decisions' in d:
            print(f"- {r['opp']} {r['depth']}bb: {d['lbr.decisions']} LBR decisions (raise {d['lbr.raises']}, call/check {d['lbr.calls']}, fold {d['lbr.folds']}), {d['lbr.hypo']} hypothetical Elite responses, {d['lbr.fallbackObs']} observations via class probe postflop, LBR CPU {d['lbr.ms']/1000:.0f}s of {r['secs']:.0f}s")
