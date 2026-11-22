# Elite Tier: Psychology and Exploitation Design Report

*Design research for the 4th AI tier ("Elite") of the 5-handed, 20bb NLHE practice game. The Elite bots play near-equilibrium underneath. This document covers the layer on top: how world-class players think, read, adapt and hide information, and how to turn that into parameters and code hooks.*

---

## 0. Framing: what "elite" means at a 20bb, 5-handed table

Two constraints matter for everything below:

1. **Stacks are shallow (20bb).** Most of the edge is preflop and in shove/fold or single-raised pots with SPR around 1–4. Exploits will mostly show up as range-width changes (open, isolate, 3-bet-shove, call-off thresholds) and fold/bluff frequencies on 1–2 streets, not deep multi-street levelling. Elite "psychology" should therefore act through a small set of knobs: **range width, bluff frequency, call-down threshold, sizing choice and timing.**
2. **Sessions are short.** A practice day is maybe 50–300 hands, far below the thousands of hands regulars use before trusting postflop HUD stats ([BlackRain79 on sample sizes](https://www.blackrain79.com/2017/11/poker-hud-stat-sample-size.html); [Poker Academy HUD guide](https://poker.academy/blog/post/poker-hud-for-you-take-the-advantage)). Real elites deal with thin samples by using **population priors**: they assume an unknown player is typical of their pool and move away from that assumption as evidence arrives. The bots should do the same, with Bayesian shrinkage toward a prior (see §5c).

The strongest benchmark is the AIs. Pluribus beat elite pros in 6-max NLHE over 10,000 hands without any opponent modelling at all. It played a fixed blueprint plus real-time search ([Brown & Sandholm 2019, *Science*](https://www.science.org/doi/10.1126/science.aay2400); [CMU news](https://www.cs.cmu.edu/news/2019/carnegie-mellon-and-facebook-ai-beats-professionals-six-player-poker)). Libratus did not exploit its opponents either. Its "self-improver" patched the **three biggest holes the pros had found each night** ([CMU on Libratus internals](https://www.cmu.edu/news/stories/archives/2017/december/ai-inner-workings.html); [Brown & Sandholm 2017](https://www.science.org/doi/10.1126/science.aao1733)). The lesson for design: **a near-unexploitable baseline is the floor. Exploitation is a cautious, bounded deviation on top of it, never a replacement.**

---

## 1. What psychologically separates world-class players from strong regulars

### 1.1 Emotional control and residual tilt
- Palomäki's thesis and papers (Univ. Helsinki) define tilt as a strong negative emotional state, set off by bad beats or losing streaks, in which the player loses control. Its main fuel is a sense of **injustice or moral indignation** ("this is so unfair"), which drives loss-chasing ([Palomäki et al. 2013, *Int. Gambling Studies*](https://www.tandfonline.com/doi/abs/10.1080/14459795.2013.780631); [thesis summary](https://www.researchgate.net/publication/261697175_New_perspectives_on_emotional_processes_and_decision_making_in_the_game_of_poker_with_special_emphasis_on_the_tilting_phenomenon)).
- Experienced players take losses more impassively and decide better (N=354 and N=417 surveys; [Palomäki, Laakasuo & Salmela 2013, *J. Gambling Studies*](https://link.springer.com/article/10.1007/s10899-012-9339-4)). Experience is also linked to trait **emotional stability** (N=478; [Laakasuo et al. 2014, *Cyberpsychology*](https://journals.sagepub.com/doi/full/10.1089/cyber.2014.0147)).
- **Residual tilt is real.** In one study, more experienced players *reported more severe tilting*. The authors' explanation: experts tilt less often per hand, but with enough volume they will eventually have bad episodes ([PokerNews summary](https://www.pokernews.com/news/2013/12/jussi-palomaki-tilt-study-17032.htm)). Anger priming lowered the mathematical accuracy of poker decisions in an N=459 experiment ([Laakasuo, Palomäki & Salmela 2015](https://link.springer.com/article/10.1007/s10899-014-9454-5)).
- Tendler's model fits this: performance is a range from A-game to C-game, and getting better (the "inchworm") means raising the **worst** end of that range, not just the peak ([Tendler, *The Mental Game of Poker*](https://www.pokerbooks.lt/books/en/The_Mental_Game_of_Poker_%20Jared_Tendler.pdf)). An elite player's C-game is still roughly a strong regular's B-game.
- **Design implication:** Elite tilt should be (a) rare, with tilt resistance around 0.97–0.99 per trigger; (b) small, shifting about ±2–4% of range width or bluff frequency rather than the ±15–30% of lower tiers; (c) fast to decay, with a half-life of roughly 3–8 hands instead of 20–50; and (d) mostly the "injustice" type, set off by a bad beat (losing as an equity favourite of 75% or more), not by ordinary losses.

### 1.2 Results-independence and risk attitude
- In Full Tilt $25/$50 data, high-stakes players played **looser and less cautiously after a big loss**, and did *worse* for it ([Smith, Levere & Kurtzman 2009, *Mgmt Sci*](https://pubsonline.informs.org/doi/abs/10.1287/mnsc.1090.1044)). Eil & Lien found a within-session **break-even effect**: players take more risk when down. They found **no house-money effect**; being up made players *more conservative*, which amounts to locking up a win ([Eil & Lien 2014, *GEB*](https://www.sciencedirect.com/science/article/abs/pii/S0899825614000797)).
- So even experienced regulars show session-frame effects. A world-class player's distinguishing trait is that **session P&L does not enter the decision function.** Fedor Holz credits years of mindset coaching with letting him detach emotionally from losses ([PokerStrategy interview](https://www.pokerstrategy.com/news/world-of-poker/Talking-self-help-and-new-ventures-with-Fedor-Holz_103365/); [PokerNews](https://www.pokernews.com/news/2017/09/fedor-holz-life-of-a-champion-episode-4-poker-masters-28992.htm)).
- **Design implication:** For Elite, set the session-frame weights (break-even chasing, house-money, locking up) to about 5–10% of Advanced-tier values. Never zero them, because a trace of human frame is part of the "residual" realism. Elites should also take thin +EV flips (for example calling a 20bb shove at about 51% pot-odds equity) as readily when up 3 buy-ins as when down 3.

### 1.3 Focus and fatigue
Short sessions make fatigue mostly irrelevant here. One small hook is still realistic: a slow "focus" variable that drops very slightly over long sessions (more than 300 hands) and adds about 1% noise to mixed-strategy frequencies. Holz said he deliberately cut his volume to about 5% partly to protect his energy ([PokerListings](https://www.pokerlistings.com/news/fedor-holz-on-poker-retirement-im-on-the-start-up-grind-now-40588)).

### 1.4 Adaptation speed and gear changes as strategy
- Polk vs Negreanu (25,000 hands HU, $200/$400) is the canonical example of deliberate gear changes. Late in the match Polk switched to frequent button limping, a strategy he had barely used, to change the dynamics ([CardPlayer](https://www.cardplayer.com/poker-news/25659-poker-strategy-changes-fuel-drama-in-home-stretch-of-polk-negreanu-grudge-match)). His post-match reads were specific, street-level leaks: Negreanu over-folded rivers after check-check lines and under-trapped after checking back the turn ([PokerNews](https://www.pokernews.com/strategy/doug-polk-reveals-how-he-won-1-2-million-vs-daniel-negreanu-39625.htm)). Elites adapt to *conditional* frequencies, not to VPIP alone.
- For lower-tier bots a gear change is a *mood*. For elites it is a *move in a repeated game*, timed against the opponent's estimated adjustment lag.

### 1.5 Levelling, image and meta-game
- Level-k and cognitive-hierarchy research finds that people typically reason about **1–2 steps** deep (Camerer, Ho & Chong 2004, *QJE*, "A Cognitive Hierarchy Model of Games", estimated mean τ ≈ 1.5). Sklansky's *Theory of Poker* frames poker psychology as multiple levels: what I have, what he has, what he thinks I have, and so on.
- The elite principle is to play **exactly one level above the opponent, not as deep as possible.** Against a level-0 novice who only looks at their own cards, levelling is wasted. You simply value-bet. Against a level-2 regular who thinks about your image, you can use image.
- Galfond: copying a solver is a mistake, and he usually follows a read when he has one. Exploitative skill is what made him the most money ([philgalfond.com](https://www.philgalfond.com/articles/want-to-win-in-theory-or-in-real-life); [X thread "The Art of Exploitation"](https://x.com/PhilGalfond/status/2014730914790834655)). Ed Miller argues the reverse emphasis: correct *frequencies* are the foundation and reads are extra edge ([Poker's 1% summary](https://premiumpokertools.com/blog/summary-of-pokers-one-percent)). Both views map onto archetypes below.

---

## 2. How elite players read and exploit opponents

### 2.1 What they track, and how fast it becomes trustworthy

The 95% CI half-width of a proportion is about `1.96·sqrt(p(1−p)/n)`. At p=0.5 that is **±31% at n=10, ±18% at n=30, ±10% at n=100**. Stats only update when their situation comes up, so "hands to trust" must be counted in *opportunities*.

| Stat | Opportunities per 100 hands (5-max, rough) | Usable read (n opps) | Typical elite use |
|---|---|---|---|
| VPIP | 100 | 20–30 hands for a rough type | width of isolation range |
| PFR, VPIP–PFR gap | 100 | 30–50 | gap >10 means a passive caller, so value-bet thin and don't bluff |
| Open-shove / 3-bet-shove % (20bb) | ~15–25 | 30+ | call-off range vs shoves |
| Fold-to-steal (blinds) | ~40 | 25 | steal width |
| Fold to c-bet | ~10–15 | 20–30 | c-bet bluff frequency |
| River bet → shown bluff ratio | ~2–4 | **every showdown is gold** | call-down threshold |
| Showdown hands vs line | ~5–10 | qualitative, each one is weighted | range-construction model |
| Sizing → strength correlation | varies | 3–5 showdowns of a pattern | "big = nuts" style tells |
| Timing → strength | every action | 5–10 baseline actions, then deviations | tie-break only |

Sources for thresholds: [BlackRain79](https://www.blackrain79.com/2017/11/poker-hud-stat-sample-size.html), [Poker Academy](https://poker.academy/blog/post/poker-hud-for-you-take-the-advantage), [gamblingcalc CI calculator](https://gamblingcalc.com/poker/stats-calculator/). Showdowns are disproportionately valuable because they reveal **the whole line's range construction** in one observation. Elites update hard on them. Bayesian opponent modelling formalises this as a prior over opponent strategies updated by observed actions, including revealed cards ([Southey et al. 2005, "Bayes' Bluff", UAI](https://arxiv.org/abs/1207.1411); [Ganzfried & Sun 2018](https://arxiv.org/abs/1603.03491)).

Timing reads are weak and context-dependent. They should only break close decisions and should be read against the player's own baseline ([Poker Academy on timing tells](https://poker.academy/blog/post/the-hidden-power-of-timing-tells)). Physical-motion research shows that even pros leak information. Observers judged pros' hand quality above chance from arm smoothness, while faces were worse than chance ([Slepian et al. 2013, *Psych. Science*](https://doi.org/10.1177/0956797613487384)). The online analogue is decision time.

### 2.2 Detecting a tilted opponent
Empirical signature after a big loss: **looser and more aggressive** ([Smith et al. 2009](https://pubsonline.informs.org/doi/abs/10.1287/mnsc.1090.1044); [Eil & Lien 2014](https://ideas.repec.org/a/eee/gamebe/v87y2014icp50-69.html)), plus faster actions, which Palomäki's qualitative work describes as "chasing". Elite response:
- **Aggressive tilt (spew):** stop bluffing, value-bet wider and thinner, call down lighter (lower the bluff-catch threshold), let them barrel. Widen 3-bet-shove-for-value and calling ranges against their shoves.
- **Passive or "giving up" tilt** (rarer: VPIP down, folds fast): steal more, bluff more.
- Duration: most tilt decays in tens of hands, so the adjustment should decay too. Expire it after about 15–30 hands without fresh evidence.

### 2.3 Target selection
At a 5-handed table with mixed tiers, elites **steer pots toward the weakest player**. They isolate limpers and loose callers wider, and prefer taking position on them. They **avoid marginal spots against other elites.** In close blind-vs-blind or 3-bet decisions versus another Elite bot they lean slightly tighter or toward GTO, because there is no edge to farm and variance with a peer only takes away time spent against the fish.

### 2.4 Exploiting novices specifically
- **No fancy bluffs against stations.** If the VPIP–PFR gap is large and fold-to-cbet is low, cut bluff frequency toward about 0.3× equilibrium.
- **Thin value.** Bet top pair weak kicker or second pair for value on 2–3 streets, and use larger value sizing against stations, since they call big bets about as often as small ones.
- **Isolation.** Raise wide over limps (about 1.3× normal width IP) and use bigger iso sizing.
- **Respect passive aggression.** When a novice suddenly raises big on the river, the population leans heavily toward value, so fold more bluff-catchers than equilibrium (Polk's "they don't bluff rivers enough" logic).
- Against level-0 players, image plays and levelling are **switched off.**

---

## 3. How elites avoid being exploited themselves

1. **Timing with no information.** Pluribus's search took 1–33 s depending on subgame complexity ([Brown & Sandholm 2019](https://www.science.org/doi/10.1126/science.aay2400)). That is a potential leak, which the humans were told not to try to read. Human elites aim for a similar pause on every decision, including easy ones ([Poker Academy](https://poker.academy/blog/post/the-hidden-power-of-timing-tells)). The goal is for **decision time to be independent of hand strength given the spot.** Time may depend on public information (street, pot size, number of options), never on private strength.
2. **Consistent sizing.** Use the same sizing per spot across the whole range, or a split by *texture* (public) rather than by hand class. Galfond warns that simplified solver approximations become exploitable precisely through sizing ([Exploiting GTO: Bet Sizing](https://www.philgalfond.com/articles/exploiting-gto-bet-sizing/)).
3. **Mixed lines.** Real mixing, via randomised frequencies, rather than "always X with Y".
4. **Safe exploitation.** The theory says the trade-off curve between exploiting a model and staying robust is optimised by **restricted Nash responses**, where one parameter p goes from GTO (p=0) to best response (p=1) ([Johanson, Zinkevich & Bowling 2007](https://poker.cs.ualberta.ca/publications/NIPS07-rnash.pdf); data-biased version: [Johanson & Bowling 2009](https://proceedings.mlr.press/v5/johanson09a/johanson09a.pdf)). Ganzfried & Sandholm show you can deviate while staying *safe* if you only risk "gifts" the opponent has already given you, i.e. chips won through their mistakes ([Safe Opponent Exploitation, 2015](https://dl.acm.org/doi/10.1145/2716322)). Practical form: **exploitation budget ≤ profit already extracted from this opponent + a small constant.**
5. **Self-patching.** Libratus tracked where it was being attacked and repaired those spots ([CMU](https://www.cmu.edu/news/stories/archives/2017/december/ai-inner-workings.html)). Elite bots should notice when the human is profiting from a specific deviation and revert that deviation (§5d).

---

## 4. Elite archetypes

All share the same solver baseline. They differ only in the overlay. Common Elite defaults: session-frame weights ×0.07 vs Advanced; tilt half-life 3–8 hands; tilt magnitude cap ±4%; no grudges beyond "noted" (memory only, no emotion).

| Param | **Solver** | **Predator** | **Pressure Machine** | **Ghost** | **Mind-Games** |
|---|---|---|---|---|---|
| exploitWeight (max p, 0–1) | 0.10–0.15 | 0.55–0.70 | 0.25–0.35 | 0.20–0.30 | 0.35–0.45 |
| Hands to full confidence (n₅₀, see §5c) | 120 | 25–35 | 60 | 80 | 50 |
| Aggression tilt of equilibrium | 0% | 0% (reads decide) | **+6 to +10%** bluff/raise freq, balanced by more value-raises | −2 to 0% | ±5%, switched by gear |
| Bluff tilt | 0% | read-driven | +8% | 0% | image-driven ±10% |
| Tilt resistance (per trigger) | 0.99 | 0.97 | 0.975 | 0.99 | 0.98 |
| Tilt type if triggered | injustice (tiny) | injustice→revenge vs the beater | aggression creep | none visible | "entitlement" (overconfident briefly) |
| Gear changes | none | when the opponent adapts | 2 gears: 'hyper' / 'hyper+' | none | deliberate, timed (§5e) |
| Timing | public-info-only, low variance | public-info-only, slightly fast | fast and rhythmic, faster under pressure (balanced) | **perfect: fixed distribution per street** | deliberately *fake* tells early, then reverses them |
| Chat | almost silent | dry, observational | terse, confident | silent | needling, image-building |
| Exploit-revert sensitivity | n/a | high (reverts after 2 drift signals) | medium | high | low (absorbs it as "image") |

**Solver ("The Machine").** Miller's "frequencies first" player, essentially Pluribus. Only exploits huge, statistically certain leaks (a station with 60%+ VPIP and a 40-point VPIP–PFR gap). Beating it requires being a solid regular yourself, which makes it the honest benchmark. Chat: "gg" at session end, nothing else.

**Predator ("The Profiler").** Galfond-style, built around reads. Gets to confidence fast (strong population prior plus heavy showdown weighting), picks the weakest seat, and attacks one leak at a time. It is the most dangerous bot against novices and the most counter-exploitable bot against a human who notices it adjusting. That is intentional: it teaches the player to change gears. Chat: "interesting fold." / "you always have it there, huh."

**Pressure Machine.** Polk/Holz-style hyper-aggression that stays balanced. Higher raise and 3-bet-shove frequencies, with the extra bluffs *paired* with more thin value raises so the overall ratio stays near equilibrium. Lean into wider calling ranges against it. Attacks capped ranges and players who over-fold to resteals.

**Ghost.** Minimal information leakage. Timing comes from a fixed per-street distribution, sizing is single per spot, and it never shows a hand unless it is forced to. Light exploits only. Teaches the player that tells are not available against everyone. Chat: none.

**Mind-Games ("The Showman").** Negreanu-style table presence and deliberate image use. Shows bluffs on purpose and then value-bets the image. Needles a tilted player. Its timing tells early in the session are *real*, then reversed once the human has had time to pick them up (§5e). Only uses image levers against players modelled at level ≥1. Against pure novices it plays like Predator.

---

## 5. Implementable mechanics (code hooks)

### (a) Opponent tilt detection
Keep per-opponent exponentially weighted moving averages (EWMAs) with a short window (half-life about 8 hands) and a long window (the whole session):
```
trigger: opp lost a pot ≥ 0.5 × starting stack OR lost as ≥75% favourite (bad beat)
tiltScore = 0
  + 1.0 * clamp((vpipShort − vpipLong)/0.15, 0, 1)      // VPIP spike ≥ +15pts
  + 0.8 * clamp((aggShort − aggLong)/0.20, 0, 1)        // raise/shove freq up
  + 0.5 * clamp((tLong − tShort)/tLong, 0, 1)           // acting faster
  + 0.7 * (showedDownTrashLastN(5) ? 1 : 0)             // spew evidence
tilted = trigger within last 20 hands AND tiltScore ≥ 1.2
adjust while tilted (scaled by exploitWeight × tiltScore/3):
  bluffFreq ×= (1 − 0.5·s); valueThreshold −= 0.08·s (bet thinner);
  callDownThreshold −= 0.10·s; callShoveRange widens by +10%·s
decay: s *= 0.9 per hand without new evidence
```
(In the game, the human's "faster actions" are measurable as real decision time.)

### (b) Image-aware adjustments after showing a bluff
```
on showdown/voluntary show where self bet with equity < 30%:
  image.bluffy += 1.0 (decays ×0.93/hand)
next ~10–15 hands vs opponents modelled level ≥ 1:
  valueBetFreq += 0.05·image.bluffy; bluffFreq −= 0.05·image.bluffy
  (opponent is expected to call lighter, so shift toward value)
on showing a big value hand after a big bet: image.nutted += 1 → bluff +5% for ~10 hands
Mind-Games: multiplier 1.5 and may voluntarily show bluffs (p=0.35); others never voluntarily show.
```
Also model *the opponent's* reaction. If their call-down rate against this bot rises after the show, the image read is confirmed. Keep it running.

### (c) Exploitation confidence ramp
Use Beta-Binomial shrinkage toward a population prior per stat, then a confidence ramp:
```
posterior p̂ = (k + α·p_prior·m) / (n + m)          // m = prior strength, ≈ 15–30 opps
confidence c = n / (n + n50)                        // n50 = archetype "hands to half confidence"
deviation  δ = p̂ − p_GTO_expected
mix        λ = exploitWeight × c × clamp(|δ|/δ_sig, 0, 1)   // δ_sig ≈ 2 × posterior SD
action policy π = (1−λ)·π_GTO + λ·π_BR(model)       // restricted-Nash-style blend
safety: cap cumulative EV risked by exploitation ≤ chipsWonFrom(opp) + 2bb (Ganzfried–Sandholm "gifts")
```
Showdowns count as 3–5 observations for the stats they reveal.

### (d) Revert to GTO when the opponent adapts
Detect adaptation as a **change point** in the opponent's stats right after this bot starts exploiting:
```
for each exploited stat: compare EWMA_short (last 15 opps) vs value at exploit start
if |Δ| > 2·SE in the direction that punishes our exploit (e.g., we over-bluff → their fold-to-cbet drops)
   OR our realised EV from the exploited node < 0 over last 10 instances:
     driftSignals++
if driftSignals ≥ revertK (Predator 2, Solver 1, Mind-Games 4):
     λ_stat → 0 over 3 hands; mark stat "contested"; reset n for that stat to n/3
```
This is the Libratus self-patching idea applied per stat.

### (e) Deliberate gear changes timed against adjustment lag
```
estimate opponent adaptation lag L = hands between our deviation start and their first detected counter-shift (prior L=40 for humans; updated per session)
Mind-Games / Pressure / Predator schedule:
  gear A (e.g. +bluff) for ~0.8·L hands → switch to gear B (value-heavy, same visible frequency of aggression) just before they catch up
  never switch on emotion: gear switches are independent of session P&L
  with probability 0.25 skip a switch (unpredictability)
```
Against opponents that never adapt (L effectively infinite, typical of novices), stay in the exploit gear.

### (f) Bet-timing policy with no information leakage
```
t = base[street] × complexity(public: #options, pot/stack, multiway) × LogNormal(0, σ)
  where σ: Ghost 0.15, Solver 0.25, others 0.30
NEVER condition on hand strength or on whether the action is a bluff.
Optional time-bank use: p=0.04 per big decision (≥ 30% of stack), independent of hand.
Mind-Games only: first ~40 hands use an honest tell (fast = strong) at amplitude 30%,
  then reverse it for ~20 hands once the human's calling behaviour shows they’re reading it
  (detect: human folds more often after our fast actions), then return to neutral.
```
Contrast: lower tiers deliberately leak timing ("Hollywood" tanks and snap-calls with the nuts). Elite bots are where those tells disappear, which teaches the lesson directly.

### (g) Elite table talk
Keep it rare: about 1 line per 25–40 hands for Predator and Mind-Games, about 1 per 150 for Solver, and never for Ghost. Never give away information. Content types:
- **Observational needle** (only when the target is modelled as tilted or level ≥1, p≈0.3 per trigger): "Rough one." / "That's three in a row, huh." / "You play the river fast."
- **Respectful acknowledgement** of a good play (deflates a hero's sense of entitlement): "Nice hand." / "Good fold."
- **Never** explains its strategy, never complains about a bad beat, and never chats in the hand it's playing (avoids "chat strength" tells).
- Mind-Games may make a false-weakness comment once per session *after* a pot, never during one.

---

## 6. Calibration targets

- Against Advanced-tier bots in sim: Elite archetypes should win roughly **+5 to +12 bb/100** (Solver lowest, Predator highest vs weak tables). Elite-vs-Elite should be about 0 ± 3.
- Against a scripted "novice" profile (VPIP 45, PFR 8, low fold-to-cbet): Predator should reach λ ≥ 0.4 within about 30 hands.
- Against a scripted "adaptive" profile that counter-exploits after 20 hands: Predator's realised win rate should not drop below Solver's by more than 1 bb/100, because of (d).
- Visible tilt for Elite: fewer than 1 episode per 300 hands, each lasting under 10 hands.

---

### Additional sources
- Palomäki, Laakasuo, Cowley & Lappi (2020), *Poker as a Domain of Expertise*, Journal of Expertise 3(2): https://www.journalofexpertise.org/articles/volume3_issue2/JoE_3_2_Palomaki_etal.pdf (skill and emotion regulation as the two pillars; win-rate SD about 70–90 bb/100).
- Tendler A/C-game and inchworm notes: https://briannuckols.com/lab/poker/notes/mental/tendler-a-to-c/
- Miller, *Poker's 1%* (Thinking Poker interview): https://www.thinkingpoker.net/2014/03/episode-71-ed-miller-on-pokers-1/
- Janda, *Applications of No-Limit Hold'em* (Two Plus Two, 2013): balanced-range construction and frequency-based defence; the conceptual basis for "consistent sizing" and minimum defence frequencies in §3.
- Camerer, Ho & Chong (2004), "A Cognitive Hierarchy Model of Games," *QJE* 119(3): typical reasoning depth about 1.5 steps.
