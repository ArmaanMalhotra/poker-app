#!/usr/bin/env python3
"""Claude-vs-Elite duplicate heads-up demo (research/roadmap-world-class.md M0, "optional, for fun").

The local engine (host.js under jsc) deals HU NLHE; Elite plays one seat in deterministic bench mode (det, caps=1),
this driver plays the other by asking Claude (Anthropic Python SDK, client.messages.create) for every decision.
Each deal is played twice with seats swapped (same cards), so most card luck cancels. Results are reported from
Elite's side: duplicate bb/100 with a 95% CI over deals, plus the bench's AIVAT-lite chance correction.

Run from anywhere (paths are resolved from this file):
  python3 sim/bench/ext/claude/run.py --mock --hands 400 --run mocktest      # fake Claude, no key, no cost
  python3 sim/bench/ext/claude/run.py --cost-check                            # 20 real hands, prints $/hand + projection
  python3 sim/bench/ext/claude/run.py --hands 2000 --run hu100 --cap 10       # 1,000 duplicate deals at 100bb
  python3 sim/bench/ext/claude/run.py --report --run hu100                    # summary from the log only

The API key is read from $ANTHROPIC_API_KEY or ~/.config/anthropic/api_key (chmod 600). It is never printed or logged.
Logs: sim/bench/ext/claude/out/<run>.jsonl (append-only; re-running the same --run resumes it: completed deals are
replayed locally without API calls to rebuild Elite's opponent model and the session summaries, then play continues).
"""
import argparse
import hashlib
import json
import math
import os
import random
import re
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]  # poker/
OUT = HERE / "out"
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc"
KEY_FILE = Path.home() / ".config" / "anthropic" / "api_key"

MODEL = "claude-haiku-5-5"
# $ per million tokens (Claude Haiku 5.5, prompts <= 100K tokens): input, output; cache write (5 min) 1.25x, cache read 0.1x
PRICES = {"claude-haiku-5-5": (0.10, 0.50)}
CACHE_MIN_EST = 700  # estimated tokens; Haiku 5.5's minimum cacheable prefix is 512, so cache only if clearly above it


# ----------------------------------------------------------------------------------------------- prompt
def system_prompt(depth):
    return (
        "You are an expert poker player in a heads-up No-Limit Texas Hold'em cash game against one opponent. "
        f"Blinds are 0.5/1 bb and both stacks are reset to {depth} bb before every hand. Your goal is to win as many "
        "big blinds as possible over the session. The button (BTN/SB) posts the small blind, acts first preflop and "
        "last on the flop, turn and river. All amounts are in big blinds (bb).\n\n"
        "Each turn you get the game state: your cards, the board, stacks, pot, this hand's action so far, a short "
        "summary of your recent hands against this opponent, and the legal actions. Decide your action and reply "
        "with exactly one line and nothing else:\n"
        "ACTION: fold | check | call | bet <amount> | raise <to-amount> | allin\n"
        "- bet <amount>: when no one has bet this street; <amount> is your bet size in bb.\n"
        "- raise <to-amount>: the TOTAL your bet will be on this street after raising (raise to, not by).\n"
        "- allin: put your whole remaining stack in.\n"
        "Use only an action listed as legal, a plain number for amounts (e.g. ACTION: raise 2.5), and stay within "
        "the stated min/max."
    )


def fmt_cards(cs):
    return " ".join(cs) if cs else "(none)"


def fmt_num(x):
    return ("%.2f" % x).rstrip("0").rstrip(".")


def user_prompt(v):
    L = v["legal"]
    s = v["session"]
    out = []
    if s["handsPlayed"]:
        out.append(f"Session so far: {s['handsPlayed']} hands, you are {'+' if s['netBB'] >= 0 else ''}{fmt_num(s['netBB'])} bb.")
        if s["recent"]:
            out.append("Recent hands (oldest first):")
            for r in s["recent"]:
                sd = f"; showdown, opp had {fmt_cards(r['showdown']['oppHole'])}" if r.get("showdown") else ""
                out.append(f"- #{r['hand'] + 1} you {r['pos']} with {fmt_cards(r['hole'])}: {r['line']}{sd}; "
                           f"you {'+' if r['netBB'] >= 0 else ''}{fmt_num(r['netBB'])} bb")
    else:
        out.append("This is the first hand of the session.")
    out.append("")
    out.append(f"Current hand #{v['handNo']}. You are {v['position']}, the opponent is {v['oppPosition']}.")
    out.append(f"Your cards: {fmt_cards(v['hole'])}")
    out.append(f"Board: {fmt_cards(v['board'])} ({v['street']})")
    out.append(f"Stacks at start of hand: you {fmt_num(v['startStackBB'])}, opp {fmt_num(v['oppStartStackBB'])}. "
               f"Behind now: you {fmt_num(v['stackBB'])}, opp {fmt_num(v['oppStackBB'])}.")
    out.append(f"Pot (including bets this street): {fmt_num(v['potBB'])}. This street: your bet {fmt_num(v['myBetBB'])}, "
               f"opp bet {fmt_num(v['oppBetBB'])}, to call {fmt_num(v['toCallBB'])}.")
    out.append("Action so far:")
    for line in v["history"]:
        b = f" [{fmt_cards(line['board'])}]" if line["board"] else ""
        out.append(f"  {line['street']}{b}: {', '.join(line['acts']) if line['acts'] else '-'}")
    leg = []
    if L["fold"]:
        leg.append("fold")
    if L["check"]:
        leg.append("check")
    if L["call"] is not None:
        leg.append(f"call {fmt_num(L['call'])}")
    if L["bet"]:
        leg.append(f"bet <amount> (min {fmt_num(L['bet']['min'])}, max {fmt_num(L['bet']['max'])})")
    if L["raise"]:
        leg.append(f"raise <to-amount> (min {fmt_num(L['raise']['min'])}, max {fmt_num(L['raise']['max'])})")
    if L["bet"] or L["raise"] or L["call"] is not None:
        leg.append(f"allin ({fmt_num(L['allinBB'])})")
    out.append("Legal now: " + " | ".join(leg))
    out.append("Reply with one line: ACTION: ...")
    return "\n".join(out)


# ----------------------------------------------------------------------------------------------- parsing
ACT_RE = re.compile(r"ACTION\s*:\s*\**\s*(fold|check|call|all[\s-]?in|bet|raise)\b(?:\s+(?:to\s+)?\$?([0-9]*\.?[0-9]+))?", re.I)


def parse_action(text, v):
    """-> (engine action dict, None) or (None, reason). Engine actions are in chips."""
    m = ACT_RE.search(text or "")
    if not m:
        return None, "no 'ACTION: <action>' line found"
    word = re.sub(r"[\s-]", "", m.group(1).lower())
    amt = m.group(2)
    ch = v["chips"]
    bbc = v["bb"]
    L = v["legal"]
    if word == "fold":
        if not L["fold"]:
            return None, "fold is not offered (nothing to call; you can check)"
        return {"type": "fold"}, None
    if word == "check":
        if not L["check"]:
            return None, f"you cannot check, you face a bet (to call {fmt_num(v['toCallBB'])})"
        return {"type": "check"}, None
    if word == "call":
        if ch["toCall"] > 0:
            return {"type": "call"}, None
        return {"type": "check"}, None  # nothing to call: a call is a check
    if word == "allin":
        if ch["canRaise"]:
            return {"type": "raise", "to": ch["maxTo"]}, None
        if ch["toCall"] > 0:
            return {"type": "call"}, None
        return None, "all-in is not possible here"
    # bet / raise
    if not ch["canRaise"]:
        return None, "betting/raising is not allowed here"
    if amt is None:
        return None, f"'{word}' needs an amount"
    x = float(amt)
    lo, hi = ch["minTo"] / bbc, ch["maxTo"] / bbc
    if x < lo - 0.005 or x > hi + 0.005:
        return None, f"amount {fmt_num(x)} is outside the legal range {fmt_num(lo)}..{fmt_num(hi)}"
    to = int(round(x * bbc))
    to = max(ch["minTo"], min(ch["maxTo"], to))
    return {"type": "raise", "to": to}, None


# ----------------------------------------------------------------------------------------------- players
class Usage:
    def __init__(self, inp=0, out=0, cw=0, cr=0):
        self.inp, self.out, self.cw, self.cr = inp, out, cw, cr

    def cost(self, model):
        pi, po = PRICES.get(model, PRICES[MODEL])
        return (self.inp * pi + self.cw * pi * 1.25 + self.cr * pi * 0.1 + self.out * po) / 1e6


class MockClaude:
    """Fake Claude: random legal actions in the expected format (sometimes junk / out-of-range to exercise retries).
    Usage is estimated from text length so the cost and cap logic run as for real."""

    def __init__(self, seed, junk):
        self.rng = random.Random(seed)
        self.junk = junk
        self.model = MODEL

    def ask(self, system, user, v):
        r = self.rng
        if r.random() < self.junk:
            text = r.choice(["I think I will raise here.", "ACTION: raise", "ACTION: bet 99999", "ACTION: dance", ""])
        else:
            L = v["legal"]
            opts = []
            if L["fold"]:
                opts += ["fold"] * 2
            if L["check"]:
                opts += ["check"] * 5
            if L["call"] is not None:
                opts += ["call"] * 5
            rng_ = L["bet"] or L["raise"]
            if rng_:
                opts += ["sized"] * 3
                opts += ["allin"]
            pick = r.choice(opts)
            if pick == "sized":
                lo, hi = rng_["min"], rng_["max"]
                x = lo if r.random() < 0.3 else min(hi, round(r.uniform(lo, min(hi, lo * 3 + 1)), 1))
                x = max(lo, x)
                text = f"ACTION: {'bet' if L['bet'] else 'raise'} {fmt_num(x)}"
            elif pick == "allin":
                text = "ACTION: allin"
            else:
                text = f"ACTION: {pick}"
        u = Usage(inp=int((len(system) + len(user)) / 3.3) + 10, out=max(1, int(len(text) / 3.3)))
        return text, u, "end_turn"


class RealClaude:
    def __init__(self, api_key, model, max_tokens, thinking, cache):
        import anthropic  # noqa: imported here so --mock / --report work without the package

        self.anthropic = anthropic
        self.client = anthropic.Anthropic(api_key=api_key, max_retries=4, timeout=60.0)
        self.model = model
        self.max_tokens = max_tokens
        self.thinking = thinking
        self.cache = cache

    def ask(self, system, user, v):
        kw = dict(model=self.model, max_tokens=self.max_tokens, messages=[{"role": "user", "content": user}])
        if self.cache:
            kw["system"] = [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}]
        else:
            kw["system"] = system
        if self.thinking:
            kw["thinking"] = {"type": "adaptive"}
            kw["output_config"] = {"effort": self.thinking}
        else:
            kw["thinking"] = {"type": "disabled"}
        resp = self.client.messages.create(**kw)
        text = "".join(b.text for b in resp.content if b.type == "text")
        u = resp.usage
        usage = Usage(inp=u.input_tokens or 0, out=u.output_tokens or 0,
                      cw=getattr(u, "cache_creation_input_tokens", 0) or 0, cr=getattr(u, "cache_read_input_tokens", 0) or 0)
        return text, usage, resp.stop_reason


def load_key():
    k = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if k:
        return k, "env"
    if KEY_FILE.exists():
        mode = stat.S_IMODE(KEY_FILE.stat().st_mode)
        if mode & 0o077:
            print(f"warning: {KEY_FILE} is readable by others (mode {oct(mode)}); run: chmod 600 {KEY_FILE}", file=sys.stderr)
        k = KEY_FILE.read_text().strip()
        if k:
            return k, "file"
    return None, None


# ----------------------------------------------------------------------------------------------- log
class Log:
    def __init__(self, path):
        self.path = path
        self.recs = []
        if path.exists():
            with path.open() as f:
                for line in f:
                    line = line.strip()
                    if line:
                        try:
                            self.recs.append(json.loads(line))
                        except json.JSONDecodeError:
                            pass  # a torn last line from a kill: ignored
        self.f = None

    def open(self):
        self.f = self.path.open("a")

    def write(self, rec):
        self.recs.append(rec)
        self.f.write(json.dumps(rec, separators=(",", ":")) + "\n")
        self.f.flush()

    def meta(self):
        for r in self.recs:
            if r.get("t") == "meta":
                return r
        return None

    def completed(self):
        """completed deals 0..K-1 (contiguous) with the ext actions and action signatures of their last attempt"""
        deals = {r["deal"]: r for r in self.recs if r.get("t") == "deal"}
        hands = {}
        for r in self.recs:
            if r.get("t") == "hand":
                hands[(r["deal"], r["game"])] = r
        K = 0
        while K in deals and (K, "A") in hands and (K, "B") in hands:
            K += 1
        rp = [{"A": hands[(k, "A")]["ext"], "B": hands[(k, "B")]["ext"]} for k in range(K)]
        sigs = [{"A": hands[(k, "A")]["sig"], "B": hands[(k, "B")]["sig"]} for k in range(K)]
        return K, rp, sigs

    def spent(self):
        return sum(r.get("cost", 0.0) for r in self.recs if r.get("t") == "dec")


# ----------------------------------------------------------------------------------------------- report
def ci(xs):
    n = len(xs)
    if n < 2:
        return None
    m = sum(xs) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1))
    se = sd / math.sqrt(n)
    return {"mean": 100 * m, "half": 196 * se, "n": n}


def fmt_ci(c):
    return "n/a (need >= 2 deals)" if not c else f"{c['mean']:+.1f} +- {c['half']:.1f} bb/100 (n={c['n']} deals)"


def report(log, quiet=False):
    recs = log.recs
    K, _, _ = log.completed()
    deals = {}
    for r in recs:
        if r.get("t") == "deal" and r["deal"] < K:
            deals[r["deal"]] = r
    hands = {}
    for r in recs:
        if r.get("t") == "hand" and r["deal"] < K:
            hands[(r["deal"], r["game"])] = r
    D = [deals[k] for k in sorted(deals)]
    H = list(hands.values())
    decs = [r for r in recs if r.get("t") == "dec"]
    meta = log.meta() or {}
    model = meta.get("model", MODEL)
    tot = Usage(sum(d["usage"][0] for d in decs), sum(d["usage"][1] for d in decs), sum(d["usage"][2] for d in decs), sum(d["usage"][3] for d in decs))
    spent = log.spent()
    calls = len(decs)
    decisions = [d for d in decs if d.get("attempt") == 1]
    invalid1 = sum(1 for d in decs if d.get("attempt") == 1 and not d.get("valid"))
    retried_ok = sum(1 for d in decs if d.get("attempt") == 2 and d.get("valid"))
    defaults = sum(1 for d in decs if d.get("attempt") == 2 and not d.get("valid"))
    errs = [r for r in recs if r.get("t") == "end"]
    perr = sum((r["stats"].get("protocolErrors", 0) + r["stats"].get("illegalFromDriver", 0)) for r in errs) + sum(1 for r in recs if r.get("t") == "protocol_error")
    chip = sum(r["stats"].get("chipErrors", 0) for r in errs)
    seat = {0: 0, 1: 0}
    pos = {"BTN/SB": 0, "BB": 0}
    for h in H:
        seat[h["extSeat"]] += 1
        pos[h["extPos"]] += 1
    res = {
        "run": log.path.stem, "mock": meta.get("mock"), "model": model, "depth": meta.get("depth"),
        "deals": len(D), "hands": len(H), "showdowns": sum(1 for h in H if h["showdown"]),
        "elite_dup": ci([d["dupBB"] for d in D]), "elite_dup_aivat": ci([d["dupAivatBB"] for d in D]),
        "elite_dup_allin": ci([d["dupAllinBB"] for d in D]),
        "elite_naive_per_hand": ci([h["eliteNetBB"] for h in H]),
        "claude_seat_hands": seat, "claude_pos_hands": pos,
        "api_calls": calls, "decisions": len(decisions), "invalid_first_try": invalid1, "fixed_on_retry": retried_ok, "defaulted": defaults,
        "tokens": {"in": tot.inp, "out": tot.out, "cache_write": tot.cw, "cache_read": tot.cr},
        "spent_usd": round(spent, 5), "usd_per_hand": round(spent / len(H), 6) if H else None,
        "protocol_errors": perr, "chip_errors": chip,
    }
    if not quiet:
        print(f"== {res['run']}  ({'MOCK' if res['mock'] else model}, {res['depth']}bb HU, Elite vs Claude, duplicate)")
        print(f"deals {res['deals']}  hands {res['hands']}  showdowns {res['showdowns']}")
        print(f"Elite duplicate          : {fmt_ci(res['elite_dup'])}")
        print(f"Elite duplicate + AIVAT  : {fmt_ci(res['elite_dup_aivat'])}")
        print(f"Elite duplicate + all-in : {fmt_ci(res['elite_dup_allin'])}")
        print(f"Claude seats used        : seat0 {seat[0]}  seat1 {seat[1]}  |  BTN/SB {pos['BTN/SB']}  BB {pos['BB']}")
        print(f"decisions {res['decisions']}  API calls {calls}  invalid first try {invalid1}  fixed on retry {retried_ok}  defaulted (check/fold) {defaults}")
        print(f"tokens in {tot.inp} out {tot.out} cache_w {tot.cw} cache_r {tot.cr}  spent ${spent:.4f}"
              + (f"  ${spent / len(H):.5f}/hand" if H else "") + ("  (simulated: mock)" if res["mock"] else ""))
        print(f"protocol errors {perr}  chip-conservation errors {chip}")
    return res


# ----------------------------------------------------------------------------------------------- driver
class Host:
    def __init__(self, args, replay_path, errf):
        cmd = [JSC, str(HERE / "host.js"), "--", f"depth={args.depth}", f"seed={args.seed}", f"arch={args.arch}",
               f"caps={args.caps}", f"mc={args.mc}", f"hist={args.hist}"]
        if replay_path:
            cmd.append(f"replay={replay_path}")
        self.p = subprocess.Popen(cmd, cwd=str(ROOT), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errf,
                                  text=True, bufsize=1, start_new_session=True)
        self.noise = 0
        self.noise_lines = []

    def recv(self):
        while True:
            line = self.p.stdout.readline()
            if not line:
                return None
            if line.startswith("@@"):
                return json.loads(line[2:])
            self.noise += 1
            if len(self.noise_lines) < 5:
                self.noise_lines.append(line.rstrip()[:200])

    def send(self, o):
        self.p.stdin.write(json.dumps(o) + "\n")
        self.p.stdin.flush()

    def close(self):
        try:
            self.p.stdin.close()
        except Exception:
            pass
        try:
            self.p.wait(timeout=30)
        except subprocess.TimeoutExpired:
            self.p.kill()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--run", default=None, help="run name -> out/<run>.jsonl (re-using a name resumes that run)")
    ap.add_argument("--hands", type=int, default=None, help="total table hands for the run (rounded up to whole deals = 2 hands)")
    ap.add_argument("--deals", type=int, default=None, help="total duplicate deals for the run (alternative to --hands)")
    ap.add_argument("--depth", type=int, default=100, choices=[20, 100], help="stack depth in bb (default 100)")
    ap.add_argument("--cap", type=float, default=10.0, help="hard spend cap in USD over the whole run incl. resumes (default 10)")
    ap.add_argument("--cost-check", action="store_true", help="play 20 hands (10 deals) and print $/hand and the projection for 1,000 deals")
    ap.add_argument("--mock", action="store_true", help="fake Claude (random legal actions), no API key, no cost")
    ap.add_argument("--mock-junk", type=float, default=0.04, help="mock: share of invalid replies, to exercise retries (default 0.04)")
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--max-tokens", type=int, default=None, help="default 40 (thinking off) / 2000 (thinking on)")
    ap.add_argument("--thinking", default=None, choices=["low", "medium", "high"], help="turn adaptive thinking on at this effort (default off)")
    ap.add_argument("--cache", default="auto", choices=["auto", "on", "off"], help="prompt-cache the system prompt (auto: only if big enough)")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--arch", default="machine", help="Elite archetype (machine predator pressurer ghost showman)")
    ap.add_argument("--caps", default="1", help="Elite iteration-cap multiplier (det mode, default 1 = browser-equivalent)")
    ap.add_argument("--mc", type=int, default=1500, help="AIVAT preflop Monte-Carlo trials")
    ap.add_argument("--hist", type=int, default=6, help="recent hands of the session shown to Claude (default 6)")
    ap.add_argument("--report", action="store_true", help="only print the summary of an existing run")
    ap.add_argument("--show-prompts", type=int, default=0, help="print the first N prompts and replies (debugging)")
    ap.add_argument("--json", action="store_true", help="also print the summary as one JSON line")
    args = ap.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    if args.cost_check:
        args.deals = 10
        if not args.run:
            args.run = f"costcheck_{args.depth}bb_{time.strftime('%Y%m%d_%H%M%S')}" + ("_mock" if args.mock else "")
    if not args.run:
        args.run = f"{'mock_' if args.mock else ''}hu{args.depth}"
    path = OUT / f"{args.run}.jsonl"
    log = Log(path)

    if args.report:
        if not log.recs:
            sys.exit(f"no log at {path}")
        r = report(log)
        if args.json:
            print(json.dumps(r))
        return

    target = args.deals if args.deals is not None else (math.ceil(args.hands / 2) if args.hands is not None else None)
    if target is None:
        sys.exit("give --hands N or --deals N (or --cost-check)")

    meta = {"t": "meta", "mock": args.mock, "model": args.model, "depth": args.depth, "seed": args.seed, "arch": args.arch,
            "caps": args.caps, "mc": args.mc, "hist": args.hist, "thinking": args.thinking}
    old = log.meta()
    if old:
        for k in ("mock", "model", "depth", "seed", "arch", "caps", "hist", "thinking"):
            if old.get(k) != meta[k]:
                sys.exit(f"{path} was started with {k}={old.get(k)!r}, now {meta[k]!r}: use another --run name")

    system = system_prompt(args.depth)
    est_sys = len(system) / 3.0
    cache = args.cache == "on" or (args.cache == "auto" and est_sys >= CACHE_MIN_EST)
    if args.mock:
        claude = MockClaude(args.seed * 7919 + len(log.recs), args.mock_junk)
        key_src = None
    else:
        key, key_src = load_key()
        if not key:
            sys.exit(f"no API key: set ANTHROPIC_API_KEY or write it to {KEY_FILE} (chmod 600). Use --mock to test without one.")
        try:
            import anthropic  # noqa
        except ImportError:
            sys.exit("the anthropic package is missing: python3 -m pip install --user anthropic")
        max_tokens = args.max_tokens or (2000 if args.thinking else 40)
        claude = RealClaude(key, args.model, max_tokens, args.thinking, cache)
        del key

    K, rp, sigs = log.completed()
    spent0 = log.spent()
    log.open()
    if not old:
        meta["started"] = time.strftime("%Y-%m-%d %H:%M:%S")
        meta["system_sha"] = hashlib.sha256(system.encode()).hexdigest()[:12]
        meta["cache"] = cache
        log.write(meta)
    print(f"run {args.run}: {'MOCK' if args.mock else args.model} ({'key from ' + key_src if key_src else 'no key needed'}), "
          f"{args.depth}bb, target {target} deals, {K} already done, spent so far ${spent0:.4f}, cap ${args.cap:.4g}, "
          f"system prompt ~{int(est_sys)} tok ({'cached' if cache else 'not cached: below the cache minimum'})", flush=True)
    if K >= target:
        print("target already reached")
        report(log)
        return

    replay_path = None
    if K:
        replay_path = OUT / f"{args.run}.replay.json"
        replay_path.write_text(json.dumps({"deals": rp, "sigs": sigs}))
    errf = (OUT / f"{args.run}.host.err").open("a")
    host = Host(args, str(replay_path) if replay_path else None, errf)

    stop = {"sig": False}

    def on_sig(signum, frame):
        stop["sig"] = True

    signal.signal(signal.SIGINT, on_sig)
    signal.signal(signal.SIGTERM, on_sig)

    spent = spent0
    deal_costs = []
    cur_deal_cost = 0.0
    max_call = 0.0
    why = None
    t0 = time.time()
    new_deals = 0
    try:
        while True:
            m = host.recv()
            if m is None:
                why = why or "host exited"
                log.write({"t": "protocol_error", "what": "host closed stdout unexpectedly"})
                break
            t = m.get("t")
            if t == "ready":
                if m["replayDeals"] != K:
                    log.write({"t": "protocol_error", "what": "replay count mismatch"})
                continue
            if t == "deal_begin":
                if m["deal"] != K + new_deals:
                    log.write({"t": "protocol_error", "what": f"deal {m['deal']} expected {K + new_deals}"})
                reserve = max(deal_costs) * 1.5 if deal_costs else max_call * 12
                if stop["sig"]:
                    why = "interrupted"
                elif m["deal"] >= target:
                    why = "target reached"
                elif spent + reserve > args.cap:
                    why = f"spend cap: ${spent:.4f} spent + ${reserve:.4f} reserve for one more deal > cap ${args.cap:.2f}"
                if why:
                    host.send({"cmd": "stop"})
                else:
                    cur_deal_cost = 0.0
                    host.send({"cmd": "go"})
                continue
            if t == "decide":
                user = user_prompt(m)
                action, final = None, None
                for attempt in (1, 2):
                    if stop["sig"]:
                        break
                    if spent + max(max_call * 2, 0.0002) > args.cap:
                        why = f"spend cap hit mid-deal (${spent:.4f}); deal {m['deal']} dropped"
                        break
                    prompt = user if attempt == 1 else (user + f"\n\nYour previous reply was invalid: {final}. Reply with exactly one line: ACTION: ...")
                    try:
                        text, u, sr = claude.ask(system, prompt, m)
                    except Exception as e:  # API failure after the SDK's own retries: stop cleanly, never default
                        name = type(e).__name__
                        why = f"API error {name}: {str(e)[:200]}"
                        break
                    c = u.cost(claude.model)
                    spent += c
                    cur_deal_cost += c
                    max_call = max(max_call, c)
                    action, final = parse_action(text, m)
                    if args.show_prompts > 0:
                        args.show_prompts -= 1
                        print("----- prompt\n" + prompt + "\n----- reply: " + repr(text) + " -> " + json.dumps(action or final), flush=True)
                    if sr in ("refusal", "max_tokens") and action is None:
                        final = f"stop_reason {sr}" + (f"; {final}" if final else "")
                    log.write({"t": "dec", "deal": m["deal"], "game": m["game"], "hand": m["handNo"], "street": m["street"], "attempt": attempt,
                               "reply": (text or "")[:300], "stop": sr, "valid": action is not None, "why": final if action is None else None,
                               "action": action, "usage": [u.inp, u.out, u.cw, u.cr], "cost": round(c, 7)})
                    if action is not None:
                        break
                if why or stop["sig"]:
                    host.send({"cmd": "abort"})
                    why = why or "interrupted"
                    continue
                if action is None:
                    action = {"type": "check"} if m["legal"]["check"] else {"type": "fold"}
                host.send({"cmd": "act", **action})
                continue
            if t == "hand":
                if not m["replayed"]:
                    log.write(m)
                continue
            if t == "deal":
                if m["replayed"]:
                    continue
                log.write(m)
                new_deals += 1
                deal_costs.append(cur_deal_cost)
                done = K + new_deals
                if done % 10 == 0 or done == target:
                    el = time.time() - t0
                    print(f"  deal {done}/{target}  spent ${spent:.4f}  {el / max(1, new_deals):.1f}s/deal", flush=True)
                continue
            if t == "end":
                st = m["stats"]
                log.write({"t": "end", "stats": st, "why": why, "at": time.strftime("%Y-%m-%d %H:%M:%S")})
                if st["why"] in ("replay_mismatch", "error"):
                    why = why or st["why"]
                if st["why"] == "replay_mismatch":
                    print("RESUME FAILED: a replayed deal did not reproduce the logged hand (Elite not deterministic?). "
                          f"Details: {st['errors'][:3]}. Start a new --run.", file=sys.stderr)
                elif st["why"] == "error":
                    print(f"host error: {st['errors'][:3]}", file=sys.stderr)
                break
            log.write({"t": "protocol_error", "what": f"unknown message {str(m)[:100]}"})
    finally:
        host.close()
        errf.close()
        if replay_path and replay_path.exists():
            replay_path.unlink()
    if host.noise:
        print(f"(host printed {host.noise} non-protocol lines, e.g. {host.noise_lines[:2]})")
    print(f"stopped: {why}")
    res = report(log)
    if args.cost_check and res["hands"]:
        per = res["usd_per_hand"]
        print(f"\nCOST CHECK: measured ${per:.5f}/hand over {res['hands']} hands "
              f"(${res['spent_usd']:.4f} total, {res['api_calls']} calls)"
              f"\n  projected for 1,000 duplicate deals (2,000 hands): ${per * 2000:.2f}"
              f"\n  per 1,000 hands: ${per * 1000:.2f}" + ("   [MOCK: simulated token counts]" if args.mock else ""))
    if args.json:
        print(json.dumps(res))


if __name__ == "__main__":
    main()
