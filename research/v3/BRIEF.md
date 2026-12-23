# Elite v3: shared brief for every agent (23-24 Dec 2026)

**Goal.** Make the Elite bot clearly stronger: closer to solver (GTO Wizard) play, and better at beating people. Build improvements; do not spend the night certifying them. Main target format: 6-max around 20bb (4-7 players, 15-40bb, cash and tournament). Heads-up 100-200bb is the theory yardstick.

**Read first (skim, do not re-derive):** `research/overnight/SUMMARY.md`, `hu.md`, `pop.md`, `multi.md` (latest results, what is on/off and why), `research/roadmap-humans.md`. As needed: `elite-v2.md`, `elite-diagnosis.md`, `gto_reference_numbers.md`, `h2-human-deviations.md`, `elite_psychology.md`, `phase2_*.md`. CONFIG at the top of `js/ai/elite.js` documents every switch.

**Your worktree.** You get one path and one branch, cut from `elite-v3`. Work and commit only there (small commits). Never touch another worktree, `main`, or `elite-v3`; never push or deploy; no bare `git stash`. The coordinator merges.

**Rules that always hold**
- No cheating: bots use only public information (seat view). No collusion between bots.
- Other tiers unchanged: `sim/bench/diag/tier_hash.js` must print `99d31d41`.
- **No network play:** no GTO Wizard, no Slumbot. Old logs for offline mining: `/Users/armaanmalhotra/astro205_claude/poker/sim/archive/` (`measure2/out/gtow/bbfix.jsonl` = 12k hands with GTO Wizard's real cards). Web research (WebSearch / web-fetch) is fine. Never put project or personal details in outside requests.
- The repo is PUBLIC. Never commit keys, raw human hands, names or emails. Do not copy code from AGPL or unlicensed repos.
- It runs in a browser: no new heavy downloads (> ~1 MB) and no think time the app can't afford.
- Every change sits behind a CONFIG switch with a comment saying what and why. Keep your new CONFIG keys in ONE block tagged with your branch name, and avoid reformatting shared code: about ten branches will be merged.

**CPU etiquette (10 cores, 16 GB, about 12 GB disk, shared by everyone)**
- jsc = `/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc` (no Node here).
- Run every jsc job longer than ~5 s through `sim/slot.sh <cmd...>` (8 machine-wide slots). Use at most 3 slots at once per agent.
- Split a big bench into independent seeds and run the parts at the same time. Aim for about a minute per script; go longer only when the answer needs it, never over ~20 min of wall time per question. Long jobs: background them and carry on.
- Full test suite: `sim/partest.sh` (~1.5-4 min). Run it before your final commit; run single tests (`sim/partest.sh elite pfx`) while working.

**Evidence standard: quick but honest.** Use paired tests (`dup.js` det=1 rs=1 perdeal=1, same seeds, on vs off), a few hundred to ~2k deals, against several opponents (`ref=elite-ref`, advanced, beginner, `h:low`, `h:hhq`, `h:pros`, `s:station`...), plus LBR (`opp=lbr:fcpa`) if you touch how Elite defends. Direct measures often beat bb/100: exploitability of a solve, distance to a high-iteration solve, EV lost at replayed spots.
- Default ON if it is (a) a clear bug fix or a theory-correct gain on a direct measure and (b) not significantly negative anywhere you looked.
- Default OFF if it is speculative or one check is significantly bad. Say which.
- Report numbers with 95% CIs and deal counts, and say plainly when something is not significant. If you try many variants, say how many, and confirm the winner on fresh seeds.

**Deliverable.** `research/v3/<name>.md` (1-2 pages, plain English): what you found, what you changed (switches and defaults), evidence, what is left. Your final message: at most 25 lines covering the head commit, switches with defaults and evidence, merge risks, best next ideas. Say what you did not verify.
