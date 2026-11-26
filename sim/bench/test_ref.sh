#!/bin/bash
# Smoke test for the frozen reference Elite (sim/bench/ref/elite-ref, lib.js loadRef, dup.js ref=).
#   1. Elite vs elite-ref with the same archetype while the live code equals the snapshot: every deal must pair to
#      exactly 0 (HU duplicate, both seats; holds only while js/ matches the snapshot, i.e. at 309417d). With the default
#      archetype cycling the two seats play different archetypes, so the paired result is not 0; 1b checks instead that
#      Elite vs elite-ref then equals Elite vs Elite deal for deal.
#   2. elite-ref as the target vs Advanced plays deal-for-deal identically to the live Elite on the same seed
#      (same caveat).
#   3. Isolation: econf=noExploit:true (a live-Elite CONFIG switch) leaves elite-ref's results unchanged (always holds).
#   4. Snapshot integrity: md5 of every file vs MANIFEST (always holds).
# usage: sim/bench/test_ref.sh [hands per block, default 12]
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
H=${1:-12}; T=$(mktemp -d); C="n=2 depth=20 hands=$H blocks=2 seed=5 caps=0.35 perdeal=1"
R=sim/bench/ref/elite-ref
( cd $R && md5 -r $(awk '{print $2}' MANIFEST.md5) | diff - MANIFEST.md5 > /dev/null ) && echo "PASS 4 snapshot md5" || echo "FAIL 4 snapshot md5"
$J sim/bench/dup.js -- target=elite:machine opp=ref:machine $C > $T/1.json &
$J sim/bench/dup.js -- opp=ref $C > $T/1r.json &
$J sim/bench/dup.js -- opp=elite $C > $T/1e.json &
$J sim/bench/dup.js -- target=ref opp=advanced $C > $T/2r.json &
$J sim/bench/dup.js -- target=elite opp=advanced $C > $T/2e.json &
$J sim/bench/dup.js -- target=ref opp=advanced $C econf=noExploit:true > $T/3.json &
wait
python3 - "$T" <<'PY'
import json, sys
d = sys.argv[1]
L = lambda f: json.load(open(d + '/' + f))
a = L('1.json'); x = a['perDealAivat']
print(('PASS' if a['refEliteDecisions'] > 0 and all(v == 0 for v in x) else 'FAIL') + ' 1 Elite vs elite-ref (same archetype): %d deals, %d ref decisions, max |deal| %.4f bb, %s' % (len(x), a['refEliteDecisions'], max(abs(v) for v in x), a['dupAivat']))
p, q = L('1r.json'), L('1e.json')
print(('PASS' if p['perDealAivat'] == q['perDealAivat'] else 'FAIL') + ' 1b Elite vs elite-ref == Elite vs Elite (cycled archetypes): %s vs %s' % (p['dupAivat']['mean'], q['dupAivat']['mean']))
r, e, i = L('2r.json'), L('2e.json'), L('3.json')
print(('PASS' if r['perDealAivat'] == e['perDealAivat'] and r['refEliteDecisions'] > 0 else 'FAIL') + ' 2 ref == live vs advanced: ref %s live %s' % (r['dupAivat']['mean'], e['dupAivat']['mean']))
print(('PASS' if i['perDealAivat'] == r['perDealAivat'] else 'FAIL') + ' 3 live CONFIG change does not reach elite-ref')
PY
rm -rf $T
