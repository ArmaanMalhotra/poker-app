#!/bin/bash
# Stage 2.2 bench (research/elite-diagnosis.md "Stage 2.2 postflop search"). 4 processes per phase, ~45 min each.
#   phase a: HU 20bb / 100bb new vs old (git HEAD Elite via oldjs), 6-max 20bb new vs Advanced and the same deals with
#            the Stage 2.2 search switched off (paired, perdeal=1)
#   phase b: LBR (fcpa) vs new Elite at 20bb, own extra sizes (ownsizes.js turn+river), 3-handed 20bb new vs Advanced with and without the 3-way solver (paired)
# usage: sim/bench/stage2.sh a|b <olddir> [secs]
cd "$(dirname "$0")/../.."
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
OLD=${2:?olddir (git archive HEAD js | tar -x -C dir; pass dir/js/ai)}; T=${3:-2700}; O=sim/bench/out/stage2; mkdir -p $O
C="det=1 caps=0.35 maxsecs=$T"
OFF="cfg=leaf:eq,obsLeaf:eq,safe:off,three:false,msMul:1"
if [ "$1" = a ]; then
  $J sim/bench/dup.js -- n=2 depth=20 opp=old oldjs=$OLD hands=25 blocks=400 seed=21 $C > $O/hu20_new_old.json 2> $O/hu20_new_old.err &
  $J sim/bench/dup.js -- n=2 depth=100 opp=old oldjs=$OLD hands=25 blocks=400 seed=22 $C > $O/hu100_new_old.json 2> $O/hu100_new_old.err &
  $J sim/bench/dup.js -- n=6 depth=20 opp=advanced hands=20 blocks=400 seed=23 perdeal=1 $C > $O/6max20_new_adv.json 2> $O/6max20_new_adv.err &
  $J sim/bench/dup.js -- n=6 depth=20 opp=advanced hands=20 blocks=400 seed=23 perdeal=1 $OFF $C > $O/6max20_off_adv.json 2> $O/6max20_off_adv.err &
else
  $J sim/bench/dup.js -- n=2 depth=20 opp=lbr:fcpa hands=25 blocks=400 seed=31 $C > $O/lbr20_fcpa.json 2> $O/lbr20_fcpa.err &

  $J sim/bench/diag/ownsizes.js -- n=5 depth=50 hands=500 spots=4 seed=5 streets=3,2 refit=200 > sim/bench/diag/out/stage2/own_50b.txt 2>&1 &
  $J sim/bench/dup.js -- n=3 depth=20 opp=advanced hands=20 blocks=400 seed=33 perdeal=1 $C > $O/3h20_new_adv.json 2> $O/3h20_new_adv.err &
  $J sim/bench/dup.js -- n=3 depth=20 opp=advanced hands=20 blocks=400 seed=33 perdeal=1 cfg=three:false $C > $O/3h20_no3_adv.json 2> $O/3h20_no3_adv.err &
fi
wait
