#!/bin/bash
# Phase 2 gate suite (research/phase0/bench.md, "Phase 2 bench"). Long-memory duplicate sessions, AIVAT-lite, 95% CIs.
#
#   sim/bench/gates.sh dry       measure hands/s per matchup class (short probes, PROCS in parallel), then print the
#                                estimated wall time of the full and quick suites on PROCS (and 3/4/6) processes
#   sim/bench/gates.sh estimate  the same estimate from the last measured rates (out/gates/rates_caps<c>.json), no probes
#   sim/bench/gates.sh quick     ~1 hour on 3 processes: every gate at reduced sample size (between-stage check)
#   sim/bench/gates.sh full      >= 20k Elite hands per matchup (duplicate, rotated seats)
#   sim/bench/gates.sh validate  long-memory structure check (memcheck) + AIVAT unbiasedness tests
#   sim/bench/gates.sh report <dir>   rebuild the table for a finished run directory
#   Re-running quick/full with the same LABEL resumes: jobs whose JSON is complete are skipped.
#   sim/bench/gates.sh list quick|full   print the job list
#
# Environment: PROCS (3), SEED (101), DEPTH (20), CAPS (default 0.35; 1 = browser-equivalent iteration caps), LABEL (run name),
#   TARGET (full: Elite hands per matchup, 20000),
#   JSROOT (load the game from a copy of js/, e.g. a frozen baseline), NOEXP (the "exploitation off" switch,
#   default "econf=noExploit:true"), DRY_SECS (probe length, 75), EXTRA (extra dup.js args for every job),
#   RATESCALE (estimate only: multiply the measured per-process rates, e.g. 0.7 for 9 processes on an M4's 4 P + 6 E
#   cores when the rates were probed on 2 processes, see bench.md "Pairing fix and suite trim"),
#   OFFS (gate | all: which exploitation-off runs the full suite has; "gate" (default) = only those a gate reads, see
#   GATE_OFF below; "all" = an off run for every scripted bot, as before the trim).
# Every job runs with dup.js rs=1 (the det=1 default): per-hand RNG streams, so on/off pairs share their random draws.
# Output: sim/bench/out/gates/<LABEL>/<job>.json|.err, provenance.txt, table.md; the latest table is also copied to
#   sim/bench/out/gates/table.md.
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
MODE=${1:-dry}
PROCS=${PROCS:-3}; SEED=${SEED:-101}; DEPTH=${DEPTH:-20}; NOEXP=${NOEXP:-econf=noExploit:true}
# iteration caps (dup.js caps=): 0.35 for both suites (the project's bench setting, det=1 caps=0.35; ~2.5x faster than
# caps=1, the browser-equivalent caps). CAPS=1 runs either suite at browser-equivalent strength.
capsof() { if [ -n "$CAPS" ]; then echo $CAPS; else echo 0.35; fi; }
DRY_SECS=${DRY_SECS:-75}; EXTRA=${EXTRA:-}; RATESCALE=${RATESCALE:-1}
G=sim/bench/out/gates; mkdir -p $G
ROOTARG=""; [ -n "$JSROOT" ] && ROOTARG="jsroot=$JSROOT"

# The scripted weak-human bots of gate 1/2 (counter is gate 4a), the in-app tiers.
SCRIPTED="station overfold minraise jammer riverbluff riverhonest sizetell tilter baseline stabber nit maniac"
TIERS="advanced intermediate beginner"
# Exploitation-off runs a gate needs (research/phase0/bench.md "Pairing fix and suite trim"): gate 2's on - off for every
# single-leak bot (the Phase 0 kinds: research/phase2_research.md §8 calibration targets "against each single-leak
# scripted bot"), its control s:baseline (gain over control; "within +-1 of noExploit"), the limp-stab leak s:stabber
# (target >= +8), and gate 4a's counter (added separately below). s:nit and s:maniac are whole-style bots of gate 1 only:
# no gate reads their on - off, so their off runs are dropped unless OFFS=all.
GATE_OFF="station overfold minraise jammer riverbluff riverhonest sizetell tilter baseline stabber"
OFFS=${OFFS:-gate}; [ "$OFFS" = all ] && GATE_OFF="$SCRIPTED"

# joblist <quick|full>: lines "name|class|dup.js args". class = rate class for the time estimate.
#   HU sessions: H deals, replayed 2x (Elite in each seat); 6-max: H deals replayed 6x. blocks = sessions.
joblist() {
  local m=$1 k
  local C="depth=$DEPTH caps=$(capsof $m) seed=$SEED perdeal=1 ediag=1"
  if [ "$m" = full ]; then
    # >= TARGET Elite hands per matchup: HU sessions of 1000 deals x 2 seats, 6-max 500 deals x 6 seats
    local T=${TARGET:-20000}; local BH=$(( (T + 1999) / 2000 )) B6=$(( (T + 2999) / 3000 ))
    local CH="n=2 hands=1000 curve=100 blocks=$BH $C" C6="n=6 hands=500 curve=100 blocks=$B6 $C"
    # gate 1 (+ gate 3 curves, gate 5 tilt): Elite vs every scripted bot and tier, HU and 6-max
    for k in $SCRIPTED; do echo "hu_s_$k|$(cls hu $k)|opp=s:$k $CH"; done
    for k in $TIERS; do echo "hu_$k|hu_tier|opp=$k $CH"; done
    for k in $SCRIPTED; do echo "m6_s_$k|$(cls m6 $k)|opp=s:$k $C6"; done
    for k in $TIERS; do echo "m6_$k|m6_tier|opp=$k $C6"; done
    # gate 2 (+ gate 3 gain curves): the same deals with exploitation off (paired)
    for k in $GATE_OFF counter; do echo "hu_s_${k}_off|$(cls hu $k)|opp=s:$k $CH $NOEXP"; done
    for k in $GATE_OFF; do echo "m6_s_${k}_off|$(cls m6 $k)|opp=s:$k $C6 $NOEXP"; done
    # gate 4a: counter-exploiter (station for 300 hands, then attacks whatever moved); off is above
    echo "hu_s_counter|$(cls hu counter)|opp=s:counter $CH"
    # gate 4b: LBR (fcpa + preflop jam) with exploitation on and off; 4c: Elite vs equilibrium-only Elite
    echo "hu_lbr_fcpaj|hu_lbr|opp=lbr:fcpa+j $CH"
    echo "hu_lbr_fcpaj_off|hu_lbr|opp=lbr:fcpa+j $CH $NOEXP"
    echo "hu_eq|hu_eq|opp=eq $CH"
  else
    # quick (~1 h on 3 processes at caps 0.35): one session per matchup, prioritised. HU 400-deal sessions (800 Elite
    # hands; the counter 500 so it has 200 hands after its switch at 300), 6-max 300-deal sessions (1800 hands).
    local QH="n=2 hands=400 curve=50 blocks=1 $C" QC="n=2 hands=500 curve=50 blocks=1 $C" QS="n=2 hands=200 curve=50 blocks=1 $C"
    local Q6="n=6 hands=300 curve=60 blocks=1 $C"
    echo "hu_s_stabber|hu_s|opp=s:stabber $QH"; echo "hu_s_stabber_off|hu_s|opp=s:stabber $QH $NOEXP"
    echo "hu_s_counter|hu_station|opp=s:counter $QC"; echo "hu_s_counter_off|hu_station|opp=s:counter $QC $NOEXP"
    echo "hu_s_tilter|hu_s|opp=s:tilter $QH"
    for k in $TIERS; do echo "hu_$k|hu_tier|opp=$k $QH"; done
    echo "hu_lbr_fcpaj|hu_lbr|opp=lbr:fcpa+j $QS"
    echo "hu_eq|hu_eq|opp=eq $QS"
    for k in station stabber nit maniac baseline tilter; do echo "m6_s_$k|$(cls m6 $k)|opp=s:$k $Q6"; done
    echo "m6_s_tilter_off|m6_s|opp=s:tilter $Q6 $NOEXP"; echo "m6_s_stabber_off|m6_s|opp=s:stabber $Q6 $NOEXP"
    for k in $TIERS; do echo "m6_$k|m6_tier|opp=$k $Q6"; done
  fi
}
cls() { # rate class of a scripted matchup
  case $2 in station|counter) echo "$1_station";; jammer) echo "$1_jammer";; *) echo "$1_s";; esac
}
# hands each job plays (for the estimate): blocks * hands * n
job_hands() { local a="$1" n h b; n=$(echo "$a" | sed -E 's/.*(^| )n=([0-9]+).*/\2/'); h=$(echo "$a" | sed -E 's/.*(^| )hands=([0-9]+).*/\2/'); b=$(echo "$a" | sed -E 's/.*(^| )blocks=([0-9]+).*/\2/'); echo $((n * h * b)); }

provenance() {
  { date; git rev-parse --short HEAD 2>/dev/null; git status --short js/ 2>/dev/null | head -20; md5 js/ai/elite.js js/ai/solver.js js/ai/timing.js js/game.js js/core/engine.js sim/bench/*.js 2>/dev/null
    [ -n "$JSROOT" ] && { echo "JSROOT=$JSROOT"; md5 $JSROOT/ai/elite.js $JSROOT/ai/solver.js $JSROOT/ai/timing.js; }
    echo "MODE=$MODE SEED=$SEED DEPTH=$DEPTH CAPS=$(capsof $MODE) PROCS=$PROCS NOEXP=$NOEXP OFFS=$OFFS EXTRA=$EXTRA"; } > "$1/provenance.txt"
}

estimate() { # estimate <rates.json>: LPT-scheduled wall time of both suites
  local R=$1
  { echo "#quick"; joblist quick; echo "#full"; joblist full; } | python3 -c "
import json, sys, re
rates = json.load(open('$R'))
suites = {}; cur = None
for line in sys.stdin:
    line = line.strip()
    if line.startswith('#'): cur = line[1:]; suites[cur] = []; continue
    name, c, a = line.split('|')
    g = lambda k: int(re.search(r'(?:^| )' + k + r'=([0-9]+)', a).group(1))
    hands = g('n') * g('hands') * g('blocks')
    cp = re.search(r'(?:^| )caps=([0-9.]+)', a).group(1)
    r = rates.get(c + '@' + cp) or rates.get(c.split('_')[0] + '_s@' + cp)
    if not r: print('no rate for %s@%s (run dry with these caps)' % (c, cp)); sys.exit(1)
    suites[cur].append((name, hands, hands / (r * $RATESCALE)))
print('rates (hands/s per process, measured with %s processes in parallel; x $RATESCALE for the estimate): ' % rates.get('_procs', '?') + ', '.join('%s %.2f' % (k, v) for k, v in sorted(rates.items()) if not k.startswith('_')))
for s in ('quick', 'full'):
    js = suites[s]; tot = sum(j[2] for j in js); hands = sum(j[1] for j in js)
    print('%s: %d jobs, %d hands, %.1f process-hours' % (s, len(js), hands, tot / 3600))
    for P in sorted(set([$PROCS, 3, 4, 6])):
        loads = [0.0] * P
        for j in sorted(js, key=lambda x: -x[2]): i = loads.index(min(loads)); loads[i] += j[2]
        print('   on %d processes: ~%.1f h wall (longest job %.1f h)' % (P, max(loads) / 3600, max(j[2] for j in js) / 3600))
"
}

run_jobs() { # run_jobs <dir> < joblines
  local D=$1
  export J D ROOTARG EXTRA
  run_one() { local name="${1%%|*}" rest="${1#*|}"; local a="${rest#*|}"
    # resume: a job whose JSON is already complete is not re-run (delete it to force)
    if python3 -c "import json,sys;json.loads(open('$D/$name.json').read())" 2>/dev/null; then echo "skip $name (done)"; return; fi
    $J sim/bench/dup.js -- $a $ROOTARG $EXTRA > $D/$name.json 2> $D/$name.err
    echo "done $name $(date +%H:%M:%S) $(python3 -c "import json;r=json.loads(open('$D/$name.json').read());print('%+.1f +- %.1f bb/100, %d hands, %.1f h/s'%(r['dupAivat']['mean'],r['dupAivat']['half'],r['tableHands'],r['handsPerSec']))" 2>/dev/null || echo FAILED)"
  }
  export -f run_one
  # longest first (LPT), using the class rates if known
  python3 -c "
import sys, re, json, os
rates = json.load(open('$G/rates.json')) if os.path.exists('$G/rates.json') else {}
L = [l.rstrip('\n') for l in sys.stdin if l.strip()]
def cost(l):
    n, c, a = l.split('|'); g = lambda k: int(re.search(r'(?:^| )' + k + r'=([0-9]+)', a).group(1))
    cp = re.search(r'(?:^| )caps=([0-9.]+)', a).group(1)
    return g('n') * g('hands') * g('blocks') / (rates.get(c + '@' + cp) or 5.0)
for l in sorted(L, key=lambda l: -cost(l)): print(l)
" | tr '\n' '\0' | xargs -0 -P $PROCS -I{} bash -c 'run_one "$@"' _ {}
}

case $MODE in
  list) joblist ${2:-quick} ;;
  estimate) [ -f $G/rates.json ] || { echo "no $G/rates.json: run 'gates.sh dry' first"; exit 1; }; estimate $G/rates.json ;;
  dry)
    D=$G/dry; mkdir -p $D
    CL=$( (capsof quick; capsof full) | sort -u | tr '\n' ' ')
    echo "probing hands/s per class for ~${DRY_SECS}s each, caps $CL, on $PROCS processes ..."
    for c in $CL; do
      P="depth=$DEPTH caps=$c seed=$SEED maxsecs=$DRY_SECS $ROOTARG $EXTRA"
      printf '%s\n' "hu_s@$c|opp=s:stabber n=2 hands=60 blocks=200 $P" "hu_station@$c|opp=s:station n=2 hands=60 blocks=200 $P" \
        "hu_jammer@$c|opp=s:jammer n=2 hands=60 blocks=200 $P" "hu_tier@$c|opp=advanced n=2 hands=60 blocks=200 $P" \
        "m6_s@$c|opp=s:maniac n=6 hands=25 blocks=200 $P" "m6_station@$c|opp=s:station n=6 hands=25 blocks=200 $P" \
        "m6_jammer@$c|opp=s:jammer n=6 hands=25 blocks=200 $P" "m6_tier@$c|opp=intermediate n=6 hands=25 blocks=200 $P" \
        "hu_lbr@$c|opp=lbr:fcpa+j n=2 hands=40 blocks=200 $P" "hu_eq@$c|opp=eq n=2 hands=40 blocks=200 $P"
    done | tr '\n' '\0' | xargs -0 -P $PROCS -I{} bash -c 'l="$1"; n="${l%%|*}"; a="${l#*|}"; '"$J"' sim/bench/dup.js -- $a > '"$D"'/$n.json 2> '"$D"'/$n.err; echo "  $n done $(date +%H:%M:%S)"' _ {}
    python3 -c "
import json, glob, os
r = json.load(open('$G/rates.json')) if os.path.exists('$G/rates.json') else {}
r['_procs'] = $PROCS
for f in glob.glob('$D/*@*.json'):
    try: x = json.loads(open(f).read()); r[os.path.basename(f)[:-5]] = round(x['tableHands'] / x['secs'], 3)
    except Exception as e: print('probe failed:', f, e)
json.dump(r, open('$G/rates.json', 'w'), indent=1, sort_keys=True)
"
    echo "load average during the probes: $(uptime | sed 's/.*load averages*: //') on $(sysctl -n hw.ncpu) cores (rates scale with machine load)"
    estimate $G/rates.json ;;
  quick|full)
    LABEL=${LABEL:-$MODE-$(date +%Y%m%d-%H%M)}; D=$G/$LABEL; mkdir -p $D
    provenance $D
    [ -f $G/rates.json ] && estimate $G/rates.json | grep -A3 "^$MODE:"
    echo "running $MODE -> $D ($PROCS processes) $(date +%H:%M)"
    joblist $MODE > $D/jobs.txt
    run_jobs $D < $D/jobs.txt
    python3 sim/bench/gates.py $D > $D/table.md && cp $D/table.md $G/table.md
    cat $D/table.md ;;
  report) python3 sim/bench/gates.py ${2:?run dir} > $2/table.md && cp $2/table.md $G/table.md && cat $2/table.md ;;
  validate)
    D=$G/validate; mkdir -p $D
    echo "1. long-memory structure (memcheck): HU counter 2 sessions x 150 hands, 6-max tilter 1 session x 40 hands"
    $J sim/bench/dup.js -- opp=s:counter n=2 depth=$DEPTH hands=150 blocks=2 seed=7 caps=0.35 memcheck=1 curve=50 sopt=switch:60 $ROOTARG > $D/mem_hu.json 2> $D/mem_hu.err &
    $J sim/bench/dup.js -- opp=s:tilter n=6 depth=$DEPTH hands=40 blocks=1 seed=7 caps=0.35 memcheck=1 $ROOTARG > $D/mem_6.json 2> $D/mem_6.err &
    $J sim/bench/test_aivat.js -- n=2 hands=3000 scripted=maniac,stabber,nit,counter,tilter $ROOTARG > $D/aivat_hu.txt 2>&1 &
    wait
    $J sim/bench/test_aivat.js -- n=6 hands=2000 scripted=maniac,stabber,nit,station,tilter,jammer $ROOTARG > $D/aivat_6.txt 2>&1 &
    $J sim/bench/test_aivat.js -- n=2 hands=3000 depth=100 $ROOTARG > $D/aivat_hu100.txt 2>&1 &
    wait
    $J sim/bench/test_pairing.js -- $ROOTARG > $D/pairing.txt 2>&1 # per-hand RNG streams (rs=1): shared decks, re-synchronised draws
    for f in mem_hu mem_6; do python3 -c "
import json; r = json.loads(open('$D/$f.json').read()); m = r['memcheck']
print('$f', 'PASS' if m['pass'] else 'FAIL', {k: m[k] for k in ('seatOk','seatBad','dealsCompared','dealMismatch','countOk','countBad','countSkipped','freshOk','freshBad')})
for s in m['sessions']: print('   session', s)
for e in m['errors']: print('   ERR', e)"; done
    for f in aivat_hu aivat_6 aivat_hu100 pairing; do echo "== $f"; cat $D/$f.txt; done ;;
  *) echo "usage: gates.sh dry|estimate|quick|full|validate|report <dir>|list quick|full"; exit 1 ;;
esac
