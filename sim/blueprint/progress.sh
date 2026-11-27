#!/bin/bash
# Progress of the M1 overnight run (sim/blueprint/overnight.sh): current step, segments per seed, iteration rate, ETA.
cd "$(dirname "$0")/../.."
R=sim/blueprint/runs; OUT=$R/${TAG:-on20}
SEEDS=${SEEDS:-3}; ITERS=${ITERS:-2000000000}; SEG=${SEG:-200000000}
echo "--- ${TAG:-on20}.out:"; tail -4 $R/${TAG:-on20}.out 2>/dev/null
python3 - "$OUT" "$SEEDS" "$ITERS" "$SEG" <<'PY'
import glob, json, os, sys, time, re
out, S, IT, SEG = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
nseg = IT // SEG
for s in range(1, S + 1):
    g = [f for f in glob.glob('%s_s%d_g*.json' % (out, s)) if re.search(r'_g\d+\.json$', f)]
    g.sort(key=lambda f: int(re.search(r'_g(\d+)\.json$', f).group(1)))
    if not g:
        print('seed %d: no segment finished yet' % s); continue
    m = [os.path.getmtime(f) for f in g]
    line = 'seed %d: %d/%d segments, %.2fB iterations, last %s' % (s, len(g), nseg, json.load(open(g[-1]))['t'] / 1e9, time.strftime('%H:%M', time.localtime(m[-1])))
    if len(g) >= 2:
        per = (m[-1] - m[0]) / (len(g) - 1)
        line += ', %.0f min/segment (%.0fk it/s), training ETA %s' % (per / 60, SEG / per / 1e3, time.strftime('%a %H:%M', time.localtime(m[-1] + per * (nseg - len(g)))))
    print(line)
PY
ls $OUT.json $OUT.leaf.json ${OUT}_pair_*.json 2>/dev/null
[ -f ${OUT}_pair_summary.txt ] && cat ${OUT}_pair_summary.txt
