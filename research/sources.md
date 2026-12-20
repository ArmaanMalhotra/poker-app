# Sources for the Elite AI work

Compiled 2026-11-22. This covers every paper cited in `elite_ai_techniques.md`, `elite_psychology.md`, `gto_reference_numbers.md` and `elite-diagnosis.md`, plus the extra evaluation and opponent-modelling papers the Phase 1–2 plan relies on. Web-only sources (GTO Wizard blog posts, chart sites, forum posts) stay listed inline in those files and aren't repeated here.

## 1. Code and data: licences and use

Licences were read from each repo's `LICENSE` file, via the GitHub API (`/repos/OWNER/REPO/license`) and the raw file, on 2026-11-22.

| Item | Licence (exact) | Copyright / holder | Used for | May we copy code/data? |
|---|---|---|---|---|
| [uoftcprg/pokerkit](https://github.com/uoftcprg/pokerkit) | MIT | "Copyright (c) 2023-2026 Universal, Open, Free, and Transparent Computer Poker Research Group" | Rules oracle (Phase 0 `sim/bench/rules`); PHH parsing and replay in `sim/priors/parse_phh.py`. Offline Python only, never shipped. | Yes (MIT), keeping the notice. We only *use* it offline, so no notice is needed in `dist/`. |
| [uoftcprg/phh-dataset](https://github.com/uoftcprg/phh-dataset) (GitHub, condensed) | **MIT** (not CC-BY), per GitHub's licence detection and the `LICENSE` text | "Copyright (c) 2024-2025 Universal, Open, Free, and Transparent Computer Poker Research Group"; commit read `e47fbd5816372360bade4de5d712346fe1bb70f6` (2025-09-18) | Raw hands in `sim/data/phh/` (gitignored): Pluribus validation targets and HandHQ population priors | Raw hands must **never** ship or be committed. Only fitted aggregates (`sim/priors/*.json`) are derived works. |
| PHH dataset, full version on Zenodo | **CC-BY-4.0** | Kim, Juho. Latest version record [10.5281/zenodo.17136841](https://doi.org/10.5281/zenodo.17136841), published 2025-09-16, about 20.3 GB zip. Concept DOI (all versions): [10.5281/zenodo.10796885](https://doi.org/10.5281/zenodo.10796885). Earlier versions: 10.5281/zenodo.13997158 (2024-10-26) and 10.5281/zenodo.10796886 (2023-12-18). | Same | Allowed with attribution. The **required credit** is below. |
| [conorarmstrong/pluribus](https://github.com/conorarmstrong/pluribus) (now redirects to conorarmstrong/noregrets) | MIT | "Copyright (c) 2026 Conor Armstrong"; commit read `757f769…` | Ideas only: portfolio/UCB exploitation, range floor, k=4 leaf biases (see `phase1_notes_repos.md`) | Legally yes with the notice, but it is Rust, so we re-implement from ideas and need no notice. |
| [krukah/robopoker](https://github.com/krukah/robopoker) | MIT | "Copyright (c) 2024 Kelechi Ukah"; commit read `b6bf9e2…` | Ideas only: EMD k-means abstraction, MCCFR design, safe "worlds" re-solve | Same as above |
| [b-inary/postflop-solver](https://github.com/b-inary/postflop-solver) | **AGPL-3.0** | "Copyright (C) 2022 Wataru Inariba" | Reading for ideas (DCFR parameters, isomorphism, memory layout) | **Never copy code.** Any copied or translated code would put the whole web app under AGPL. Ideas and published algorithms only. |
| [ericgjackson/slumbot2019](https://github.com/ericgjackson/slumbot2019) | Not checked (only cited in `elite_ai_techniques.md`) | — | Reference only | Check before using anything |

### Required credit for the PHH data

The data also needs its upstream origin acknowledged: HandHQ's 2009 anonymised logs, and the Pluribus hands from Brown & Sandholm (2019), Science, supplementary data. Put this in any doc or about page that reports numbers derived from it:

> Hand-history statistics derived from: J. Kim, *A Dataset of Poker Hand Histories*, Zenodo, 2025, doi:10.5281/zenodo.17136841 (CC BY 4.0). Pluribus hands originally from N. Brown and T. Sandholm, "Superhuman AI for multiplayer poker," *Science* 365(6456), 2019 (supplementary materials). HandHQ hands: anonymised July 2009 online logs.

Docs that carry this credit so far: `phase1_pluribus_targets.md`, `phase2_priors.md` and `h2-human-deviations.md`. The last is built from the Pluribus games and HandHQ 600/1000NL; its aggregates are in `sim/priors/h2_deviations.json`, with no hands or ids.

The dataset README asks users to cite the PHH format paper (`uoftcprg/phh-std` README):

- Kim, J. (2024). Recording and Describing Poker Hands. *2024 IEEE Conference on Games (CoG)*, pp. 1–8. doi:10.1109/CoG60054.2024.10645611.

The PokerKit README asks users to cite:

- Kim, J. (2025). PokerKit: A Comprehensive Python Library for Fine-Grained Multivariant Poker Game Simulations. *IEEE Transactions on Games* 17(1), 32–39. doi:10.1109/TG.2023.3325637.

## 2. Papers: superhuman poker agents and search

- Brown, N., & Sandholm, T. (2018). Superhuman AI for heads-up no-limit poker: Libratus beats top professionals. *Science* 359(6374), 418–424. doi:10.1126/science.aao1733.
- Brown, N., & Sandholm, T. (2019). Superhuman AI for multiplayer poker. *Science* 365(6456), 885–890. doi:10.1126/science.aay2400. Supplement: https://noambrown.com/papers/19-Science-Superhuman_Supp.pdf. This is the **source of the 10,000 Pluribus hands** used in `phase1_pluribus_targets.md`.
- Moravčík, M., Schmid, M., Burch, N., Lisý, V., Morrill, D., Bard, N., Davis, T., Waugh, K., Johanson, M., & Bowling, M. (2017). DeepStack: Expert-level artificial intelligence in heads-up no-limit poker. *Science* 356(6337), 508–513. doi:10.1126/science.aam6960. arXiv:1701.01724.
- Brown, N., Sandholm, T., & Amos, B. (2018). Depth-Limited Solving for Imperfect-Information Games. *NeurIPS 2018*. arXiv:1805.08195. (Modicum; the template for k=4 continuation leaves.)
- Brown, N., Bakhtin, A., Lerer, A., & Gong, Q. (2020). Combining Deep Reinforcement Learning and Search for Imperfect-Information Games. *NeurIPS 2020*. arXiv:2007.13544. (ReBeL.)
- Zarick, R., Pellegrino, B., Brown, N., & Banister, C. (2020). Unlocking the Potential of Deep Counterfactual Value Networks. arXiv:2007.10442. (Supremus, DCFR+.)
- Brown, N., & Sandholm, T. (2019). Solving Imperfect-Information Games via Discounted Regret Minimization. *AAAI 2019*, 33(01), 1829–1836. arXiv:1809.04040.
- Brown, N., & Sandholm, T. (2017). Safe and Nested Subgame Solving for Imperfect-Information Games. *NeurIPS 2017*. arXiv:1705.02955.
- Ganzfried, S., & Sandholm, T. (2013). Action Translation in Extensive-Form Games with Large Action Spaces: Axioms, Paradoxes, and the Pseudo-Harmonic Mapping. *IJCAI 2013*, 120–128.

## 3. Papers: evaluation

- Lisý, V., & Bowling, M. (2017). Equilibrium Approximation Quality of Current No-Limit Poker Bots. *AAAI-17 Workshop on Computer Poker and Imperfect Information Games*. arXiv:1612.07547. (**LBR**, local best response; used in `sim/bench/lbr.js`.)
- Burch, N., Schmid, M., Moravčík, M., Morrill, D., & Bowling, M. (2018). AIVAT: A New Variance Reduction Technique for Agent Evaluation in Imperfect Information Games. *AAAI 2018*, 949–956. arXiv:1612.06915. (**AIVAT**; the bench's "AIVAT-lite" is its chance-only special case.)

## 4. Papers: opponent modelling and safe exploitation

- Johanson, M., Zinkevich, M., & Bowling, M. (2008). Computing Robust Counter-Strategies. *Advances in Neural Information Processing Systems 20 (NIPS 2007)*, 721–728. (**RNR**, restricted Nash response.)
- Johanson, M., & Bowling, M. (2009). Data Biased Robust Counter Strategies. *AISTATS 2009*, PMLR 5, 264–271. (**DBR**.)
- Ganzfried, S., & Sandholm, T. (2015). Safe Opponent Exploitation. *ACM Transactions on Economics and Computation* 3(2), Article 8. doi:10.1145/2716322.
- Bard, N., Johanson, M., Burch, N., & Bowling, M. (2013). Online Implicit Agent Modelling. *AAMAS 2013*, 255–262. (Portfolio of counter-strategies chosen online with bandit-style importance-sampled estimates; the template for a portfolio/bandit exploit layer.)
- Southey, F., Bowling, M., Larson, B., Piccione, C., Burch, N., Billings, D., & Rayner, C. (2005). Bayes' Bluff: Opponent Modelling in Poker. *UAI 2005*. arXiv:1207.1411.
- Ganzfried, S., & Sun, Q. (2018). Bayesian Opponent Exploitation in Imperfect-Information Games. *IEEE CIG 2018*. arXiv:1603.03491.
- Li, X., & Miikkulainen, R. (2018). Opponent Modeling and Exploitation in Poker Using Evolved Recurrent Neural Networks. *GECCO 2018*, 189–196. doi:10.1145/3205455.3205589. (**ASHE**.)
- Jacob, A. P., Wu, D. J., Farina, G., Lerer, A., Hu, H., Bakhtin, A., Andreas, J., & Brown, N. (2022). Modeling Strong and Human-Like Gameplay with KL-Regularized Search. *ICML 2022*, PMLR 162, 9695–9728. arXiv:2112.07544. (**piKL**; the human-prior target in `phase2_priors.md` §6.)

## 5. Papers: human behaviour, tilt and psychology

- Smith, G., Levere, M., & Kurtzman, R. (2009). Poker Player Behavior After Big Wins and Big Losses. *Management Science* 55(9), 1547–1555. doi:10.1287/mnsc.1090.1044.
- Eil, D., & Lien, J. W. (2014). Staying ahead and getting even: Risk attitudes of experienced poker players. *Games and Economic Behavior* 87, 50–69. https://www.sciencedirect.com/science/article/abs/pii/S0899825614000797.
- Palomäki, J., Laakasuo, M., & Salmela, M. (2013). "This is just so unfair!": A qualitative analysis of loss-induced emotions and tilting in on-line poker. *International Gambling Studies* 13(2), 255–270. doi:10.1080/14459795.2013.780631.
- Palomäki, J., Laakasuo, M., & Salmela, M. (2014). Losing more by losing it: Poker experience, sensitivity to losses and tilting severity. *Journal of Gambling Studies* 30(1), 187–200 (online 2012). doi:10.1007/s10899-012-9339-4.
- Laakasuo, M., Palomäki, J., & Salmela, M. (2015). Emotional and social factors influence poker decision making accuracy. *Journal of Gambling Studies* 31(3), 933–947. doi:10.1007/s10899-014-9454-5.
- Laakasuo, M., Palomäki, J., & Salmela, M. (2014). Poker experience and emotional stability (N=478), *Cyberpsychology, Behavior, and Social Networking* 17(12). https://journals.sagepub.com/doi/full/10.1089/cyber.2014.0147. (The title is cited as linked in `elite_psychology.md`; I haven't re-verified it.)
- Palomäki, J., Laakasuo, M., Cowley, B. U., & Lappi, O. (2020). Poker as a Domain of Expertise. *Journal of Expertise* 3(2).
- Slepian, M. L., Young, S. G., Rutchick, A. M., & Ambady, N. (2013). Quality of professional players' poker hands is perceived accurately from arm motions. *Psychological Science* 24(11), 2335–2338. doi:10.1177/0956797613487384.
- Camerer, C. F., Ho, T.-H., & Chong, J.-K. (2004). A Cognitive Hierarchy Model of Games. *Quarterly Journal of Economics* 119(3), 861–898.

## 6. Books (conceptual)

- Sklansky, D. *The Theory of Poker*. Two Plus Two Publishing (1987; 4th ed. 1999).
- Janda, M. (2013). *Applications of No-Limit Hold'em*. Two Plus Two Publishing.
- Miller, E. (2014). *Poker's 1%: The One Big Secret That Keeps Elite Players On Top*.

## 7. Population reports (web, for the Phase 2a cross-check)

- GTOkiller, *Poker Population Report 2026: GG Poker NL10 to NL50 Regulars (MDA)*, published 2026-09-16: https://gtokiller.com/population-report/gg-nl10-50/. Vendor data covering regulars only (VPIP ≤ 34, VPIP−PFR ≤ 9), 100–150bb, heads-up single-raised and 3-bet pots, 6.9M flops. The vendor does not disclose its sources.

## 8. Added for Phase 2 research (`phase2_research.md`, 2026-11-23)

PDFs read for numbers: Ganzfried & Sandholm 2011 and 2015, Johanson et al. 2008, Johanson & Bowling 2009, Bard et al. 2013, Southey et al. 2005, Li & Miikkulainen 2017, Jacob et al. 2022, Eil & Lien 2013 working paper. Text was extracted locally in the session scratchpad; nothing was stored in the repo.

**Opponent modelling and exploitation**
- Ganzfried, S., & Sandholm, T. (2011). Game Theory-Based Opponent Modeling in Large Imperfect-Information Games. *AAMAS 2011*, 533–540. https://www.cs.cmu.edu/~sandholm/opponentModeling.aamas11.pdf (**DBBR**: Dirichlet prior centred on the equilibrium, N_prior = 5; weight-shifting; Table 1 win rates.)
- Ganzfried, S., & Sandholm, T. (2015). Safe Opponent Exploitation. *ACM TEAC* 3(2):8. PDF: https://www.cs.cmu.edu/~sandholm/safeExploitation.teac15.pdf (RWYWE, BEFFE, Algorithm 6, Kuhn Table I.) Already listed in §4; the PDF link is added here.
- McCracken, P., & Bowling, M. (2004). Safe Strategies for Agent Modelling in Games. *AAAI Fall Symposium on Artificial Multi-Agent Learning*. (Safe Policy Selection with a decaying "loan" f(t) = β^t; cited via Ganzfried & Sandholm 2015.)
- Li, X., & Miikkulainen, R. (2017). Dynamic Adaptation and Opponent Exploitation in Computer Poker. *AAAI-18 Workshop on Computer Poker and Imperfect Information Games*. https://cdn.aaai.org/ocs/ws/ws0511/17239-75965-1-PB.pdf (Pattern Recognition Tree node stats and bet buckets.) Dissertation: Li, X. (2018), *Opponent Modeling and Exploitation in Poker Using Evolved Recurrent Neural Networks*, UT Austin, https://nn.cs.utexas.edu/downloads/papers/li.phd18.pdf (not retrieved).
- Adams, R. P., & MacKay, D. J. C. (2007). Bayesian Online Changepoint Detection. arXiv:0710.3742. (BOCPD, proposed for tilt and counter-adaptation detection.)
- Bard et al. 2013, Johanson et al. 2008, Johanson & Bowling 2009, Southey et al. 2005, Ganzfried & Sun 2018 and Jacob et al. 2022 are already in §4.

**Tilt and behaviour**
- Eil, D., & Lien, J. W. Working paper version (2013-03-19) of the GEB 2014 article in §5: http://jaimielien.weebly.com/uploads/1/9/6/5/19659049/eil_lien_feb2013.pdf (+0.54 pp VPIP after a recent $400 loss, −0.66 pp after a win, decaying to +0.03 / −0.10 if earlier in the session; 14–28 of 100 players significant.)
- Umar, F. (2025). *Know When to Fold'Em: a Supervised Machine Learning Approach to Tilt Detection in Online Poker*. Princeton University senior thesis (ORFE). https://theses-dissertations.princeton.edu/handle/88435/dsp013r074z41t (Composite Tilt Indicator; abstract only, PDF not publicly retrievable.)
- Wei, X., Palomäki, J., Yan, J., & Robinson, P. (2016). The Science and Detection of Tilting. *ICMR 2016*. doi:10.1145/2911996.2912019. (Facial-expression tilt detection; context only.)

**Practitioner and population sources (web)**
- GTO Wizard blog:
  - The Limits of Nodelocking
  - How To Adjust When Villain Has No Bluffs
  - Calling Down Over-Bluffed Lines in Lower Limits (S. Liakos, 2024-06-10)
  - Exploiting Profiles I (Calling Station) and III (Maniac)
  - Exploitative Dynamics
  - Profiles Explained: Modeling Exploitable Opponents
  - Isolating Limpers in Short Stack HU
  - When to Open Shove vs Different Player Profiles
  - URLs are in `phase2_research.md` "Sources".
- GTOkiller, "They Fold 59% on the River. You're Not Barreling Enough." (GG NL100–200, BTN vs BB, 18,639 opportunities): https://gtokiller.com/blog/river-triple-barrel-overfold/ (vendor data, unverified.)
- Poker Academy, "Timing tells in poker": https://poker.academy/blog/post/the-hidden-power-of-timing-tells (practitioner view; notes its own retracted statistic.)
- PokerSnowie training manual: https://www.pokersnowie.com/online-manual/training. Poker Scientist practice mode: https://www.poker-scientist.com/features/practice

## Roadmap research (2026-11-25)

Sources used for `research/roadmap-world-class.md`. Every item was read from the web; no code was copied.

**Superhuman NLHE systems**
- Moravčík et al. (2017), DeepStack, arXiv:1701.01724.
- Brown & Sandholm (2018), Libratus, *Science* 359:418, doi:10.1126/science.aao1733.
- Brown, Sandholm & Amos (2018), Modicum / depth-limited solving, arXiv:1805.08195.
- Brown & Sandholm (2019), Pluribus, *Science* 365:885, doi:10.1126/science.aay2400.
- Brown et al. (2020), ReBeL, arXiv:2007.13544. Code: facebookresearch/rebel, Apache-2.0, Liar's Dice only.
- Zarick et al. (2020), Supremus, arXiv:2007.10442.
- Zhao et al. (2022), AlphaHoldem, AAAI-22.
- Schmid et al. (2023), Student of Games, arXiv:2112.03178.
- GTO Wizard AI:
  - "Crushing a top HUNL poker bot": https://blog.gtowizard.com/crushing-a-top-hunl-poker-bot/
  - GTO Wizard Benchmark paper: arXiv:2603.23660 (CC BY 4.0).
  - Benchmark site: https://benchmark.gtowizard.com. Its client repo has no licence, so nothing is copied from it.
- Obscuro / KLUSS (ICLR 2026), arXiv:2506.01242. Fog-of-war chess, context only.
- phulin/poker2 (holdem.computer): in-browser WebGPU neural re-solver. **No licence**, so all rights are reserved and it was not read for code.

**Benchmarks and tools**
- Slumbot (E. Jackson), https://www.slumbot.com.
  - API sample: https://slumbot.com/sample_api.py
  - Usage terms: https://github.com/ericgjackson/slumbot2019/issues/49 (20–30k hands, one session, ≥ 500 ms between requests)
  - slumbot2019 is MIT-licensed.
- GTO Wizard Benchmark (client: `sim/bench/ext/gtow.py`, written from the OpenAPI spec only). Checked 2026-11-26.
  - Site and FAQ: https://benchmark.gtowizard.com. Game "HUNL 200BB" is HU NLHE, blinds 50/100, 200bb stacks reset each hand, scored server-side with AIVAT. Leaderboard ranks by the lower 95% CI bound of AIVAT bb/100.
  - Caps (FAQ, may change): 10,000 hands/day, 25,000/week, 50,000/month per user and game. Resets at UTC midnight, on Monday, and on the 1st.
  - Terms: https://benchmark.gtowizard.com/terms. Licence is for benchmarking only. No scraping or systematic querying to extract the strategy, and no training other AIs on benchmark data (§4.1). The agent must act autonomously (§4.2). No rate-limit evasion or excessive load (§5.1). Keep the key secret (§2.2). They may publish the bot's name, rank and hand histories (§3.1). Governed by Czech law.
  - API: https://researcher.gtowizard.com (Swagger at `/docs`, spec at `/openapi.json`). Header `X-API-Key`. Endpoints: `POST /hands`, `POST /hands/{id}/act`, `GET /hands/in-progress`, `GET /results`, `GET /leaderboard`, `GET /winnings`, `POST /users/request` (key request, approved by email). The reference client says about 20 concurrent hands are allowed; we play one at a time.
  - Client repo: https://github.com/gtowizard-ai/researcher-api-client. **No licence**, so it was read for the API shape only and no code was copied.
- ACPC archive: http://www.computerpokercompetition.org.
- OpenSpiel (Apache-2.0); PokerKit (MIT); RLCard (MIT); PokerRL (MIT).
- noregrets (MIT, conorarmstrong).
- matthewkennedy5/Poker (AGPL-3.0, not used).
- wasm-postflop / postflop-solver / TexasSolver (AGPL-3.0, not used).
- LLM poker:
  - PokerBench, arXiv:2501.08328
  - PokerSkill, arXiv:2605.30094
  - Husky Hold'em Bench, https://github.com/NousResearch/huskyholdem-bench (no licence)
  - PokerNews report on GTO Wizard Benchmark LLM results (2026-04)
  - Chipzen, "LLMs outscored Slumbot"
  - PokerBattle.ai (2025)

**Exploitation**
- Bard, Johanson, Burch & Bowling (2013), Online implicit agent modelling, AAMAS. https://poker.cs.ualberta.ca/publications/AAMAS13-modelling.pdf
- Ganzfried & Sandholm (2011), DBBR, AAMAS. https://www.cs.cmu.edu/~sandholm/opponentModeling.aamas11.pdf
- Ganzfried & Sandholm (2012/2015), Safe exploitation.
- Prime-safe exploitation, arXiv:2307.12338.
- Johanson, Zinkevich & Bowling (2007), RNR; Johanson & Bowling (2009), DBR; Johanson PhD thesis (2016).
- Milec, Kubíček & Lisý (AAMAS 2024), CDBR/CDRNR, arXiv:2112.12594.
- Milec, Kovařík & Lisý (AAMAS 2025), ABD, arXiv:2501.10464.
- Ganzfried & Sun, Bayesian exploitation, arXiv:1603.03491; multiplayer follow-up, arXiv:2212.06027.
- Jacob et al. (2022), piKL, arXiv:2112.07544.
- StratFormer, arXiv:2604.25796; AlphaExploitem, arXiv:2605.09150.
- GTOkiller population report, GG NL10–50 (vendor data, unaudited): https://gtokiller.com/population-report/gg-nl10-50/
- GTO Wizard blog, "The biggest failure of modern poker theory".

**Data**
- PHH dataset (uoftcprg): https://github.com/uoftcprg/phh-dataset; Zenodo https://zenodo.org/records/13997158 (CC BY 4.0; credited as in elite-v2.md §6).
- IRC Poker Database (U. Alberta): no licence stated, not used.
