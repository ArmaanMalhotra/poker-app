/* WebAssembly SIMD engine of the heads-up subgame solver (js/ai/solver.js, "wasm engine"). Built by sim/wasm/build.sh into
   js/ai/solver_wasm.js (base64). The JS side builds the hand lists, the tree and the run-outs exactly as before and lays
   them out in linear memory (Solver.prototype.wUp); this file runs the CFR iterations and the best-response / value
   passes over that flat copy. Values are single precision except the showdown sweeps' running sums. No allocation, no
   imports except the memory. Arrays per hand are padded to a multiple of 4; per-node arrays are action-major [a][h]. */
#include <wasm_simd128.h>
typedef float f32; typedef double f64; typedef int i32; typedef short i16; typedef unsigned char u8; typedef unsigned u32; typedef unsigned long long u64;
#define EX(n) __attribute__((export_name(n)))
#define R restrict
#define KL 4
#define LD(p) wasm_v128_load(p)
#define ST(p, x) wasm_v128_store(p, x)
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#define SPL wasm_f32x4_splat
#define LANE wasm_f32x4_extract_lane
enum { ACT = 0, FOLD = 1, SHOW = 2, LEAF = 3, CHANCE = 4, GADGET = 5, OPT = 6 };

/* run-out as seen by traverser i (opponent 1 - i): sorted lists and sweep plan (solver.js planOf) */
typedef struct { i32 na, nb, ng; i16 *ah, *bh; u8 *ac1, *ac2, *bc1, *bc2; i16 *smB; i32 *gs, *lt, *le; f32 *pi, *po; } Plan;
/* set of run-outs: n plans per player; or the pooled equity matrix E (hands of 0 x hands of 1: wins + half ties of 0) with
   mass = cnt x compatible mass (full enumeration, M = 0) or the matrix M of live run-outs (sampled) */
typedef struct { i32 n; Plan *pl[2]; f32 *E, *M; f32 cnt; } Ro;
typedef struct { i32 k1; f32 base, lor; i32 pq; f32 lorp, abF, aw, rm; f32 *mt; f32 mp; } Lock; /* k1 = 3 (v3-exploit): st = mp x the model policy mt[a * m + h] + (1 - mp) x st */
typedef struct Node {
  i32 t, p, A; struct Node **kids; f32 *reg, *sum; Ro *ro; Lock *lk; f32 *fix;
  f32 T, base[2], Bt; i32 cls; i32 w;
  f32 *lreg[2], *lsum[2];
  i32 nc; i32 *cards; f32 cw;
  f32 *D; i16 *bk[2]; i32 B;
  struct Cx *cx;            /* hand context below a chance node's child */
} Node;
/* hand context: the live hands of both players on a board. The root's hands, or (below a dealt card) the hands that do not
   hold the card; listed by strength on the river so that showdown sweeps are linear. ix = their index in the parent context */
typedef struct Cx { i32 n[2], m[2]; i16 *same[2]; u8 *c1[2], *c2[2]; f32 *weak; i16 *ix[2]; } Cx;
typedef struct {
  Cx *cx;
  i32 gp; f32 *alt, *ge; f32 pg, pot;
  i32 useLock;
  f32 pd, nd, sd; i32 fl;
  char *stk;
} G;
static G *g;

EX("ginit") void ginit(G *p) { g = p; }

static inline char *push(i32 b) { char *p = g->stk; g->stk += (b + 15) & ~15; return p; }
#define FA(n) ((f32 *)push((n) * 4))
EX("setcx") void setcx(Cx *c) { g->cx = c; }

static void compat(i32 i, const f32 *R r, f32 *R out) {
  i32 o = 1 - i, no = g->cx->n[o], ni = g->cx->n[i], h; const u8 *R c1 = g->cx->c1[o], *R c2 = g->cx->c2[o], *R d1 = g->cx->c1[i], *R d2 = g->cx->c2[i]; const i16 *R sm = g->cx->same[i];
  f64 Tc[52], tot = 0; for (h = 0; h < 52; h++) Tc[h] = 0;
  for (h = 0; h < no; h++) { f64 x = r[h]; tot += x; Tc[c1[h]] += x; Tc[c2[h]] += x; }
  for (h = 0; h < ni; h++) { i32 s = sm[h]; out[h] = (f32)(tot - Tc[d1[h]] - Tc[d2[h]] + (s >= 0 ? r[s] : 0)); }
  for (; h < g->cx->m[i]; h++) out[h] = 0;
}

static void matvec(i32 i, const f32 *R Q, const f32 *R r, f32 *R y) {
  const i32 m1 = g->cx->m[1], n0 = g->cx->n[0]; i32 h, q;
  if (i == 0) {
    for (h = 0; h < n0; h++) {
      const f32 *R w = Q + h * m1; v128_t a = SPL(0), b = a, c = a, d = a;
      for (q = 0; q + 16 <= m1; q += 16) {
        a = ADD(a, MUL(LD(w + q), LD(r + q))); b = ADD(b, MUL(LD(w + q + 4), LD(r + q + 4)));
        c = ADD(c, MUL(LD(w + q + 8), LD(r + q + 8))); d = ADD(d, MUL(LD(w + q + 12), LD(r + q + 12)));
      }
      for (; q < m1; q += 4) a = ADD(a, MUL(LD(w + q), LD(r + q)));
      a = ADD(ADD(a, b), ADD(c, d)); y[h] = LANE(a, 0) + LANE(a, 1) + LANE(a, 2) + LANE(a, 3);
    }
    for (; h < g->cx->m[0]; h++) y[h] = 0;
    return;
  }
  for (q = 0; q < m1; q++) y[q] = 0;
  for (h = 0; h + 4 <= n0; h += 4) {
    if (r[h] == 0 && r[h + 1] == 0 && r[h + 2] == 0 && r[h + 3] == 0) continue;
    v128_t a = SPL(r[h]), b = SPL(r[h + 1]), c = SPL(r[h + 2]), d = SPL(r[h + 3]); const f32 *R w0 = Q + h * m1, *R w1 = w0 + m1, *R w2 = w1 + m1, *R w3 = w2 + m1;
    for (q = 0; q < m1; q += 4) ST(y + q, ADD(LD(y + q), ADD(ADD(MUL(a, LD(w0 + q)), MUL(b, LD(w1 + q))), ADD(MUL(c, LD(w2 + q)), MUL(d, LD(w3 + q))))));
  }
  for (; h < n0; h++) { v128_t a = SPL(r[h]); const f32 *R w0 = Q + h * m1; for (q = 0; q < m1; q += 4) ST(y + q, ADD(LD(y + q), MUL(a, LD(w0 + q)))); }
}

/* eq[h] = pooled equity of every traverser hand (sum of wins / sum of live mass over the run-outs, Solver.share) x cm[h] */
static void share(i32 i, const f32 *R r, const Ro *ro, const f32 *R cm, f32 *R eq) {
  char *sv = g->stk; i32 ni = g->cx->n[i], mi = g->cx->m[i], h, k, q, nr = ro->n;
  if (ro->E) {
    matvec(i, ro->E, r, eq);
    if (ro->M) {
      f32 *mass = FA(mi); matvec(i, ro->M, r, mass);
      if (i == 0) for (h = 0; h < ni; h++) eq[h] = mass[h] > 0 ? cm[h] * eq[h] / mass[h] : 0.5f * cm[h];
      else for (h = 0; h < ni; h++) eq[h] = mass[h] > 0 ? cm[h] * (1 - eq[h] / mass[h]) : 0.5f * cm[h];
    } else {
      f32 c = 1 / ro->cnt;
      if (i == 0) for (h = 0; h < mi; h++) eq[h] *= c; else for (h = 0; h < mi; h++) eq[h] = cm[h] - eq[h] * c;
    }
    g->stk = sv; return;
  }
  f64 *win = (f64 *)push(ni * 8), *mass = (f64 *)push(ni * 8), *W = (f64 *)push(ni * 8), Sc[52];
  for (h = 0; h < ni; h++) win[h] = mass[h] = 0;
  for (h = 0; h < mi; h++) eq[h] = 0;
  for (k = 0; k < nr; k++) {
    const Plan *P = ro->pl[i] + k; const i16 *R bh = P->bh, *R ah = P->ah, *R smB = P->smB; const u8 *R a1 = P->ac1, *R a2 = P->ac2, *R b1 = P->bc1, *R b2 = P->bc2;
    i32 j = 0, jl, gq, na = P->na, nb = P->nb; f64 S = 0; for (h = 0; h < 52; h++) Sc[h] = 0;
    for (gq = 0; gq < P->ng; gq++) {
      i32 s = P->gs[gq], e = P->gs[gq + 1];
      for (jl = P->lt[gq]; j < jl; j++) { f64 x = r[bh[j]]; S += x; Sc[b1[j]] += x; Sc[b2[j]] += x; }
      for (q = s; q < e; q++) W[q] = S - Sc[a1[q]] - Sc[a2[q]];
      jl = P->le[gq];
      if (jl > j) {
        for (; j < jl; j++) { f64 x = r[bh[j]]; S += x; Sc[b1[j]] += x; Sc[b2[j]] += x; }
        for (q = s; q < e; q++) { i32 z = smB[q]; W[q] = 0.5 * (W[q] + S - Sc[a1[q]] - Sc[a2[q]] + (z >= 0 ? r[bh[z]] : 0)); }
      }
    }
    for (; j < nb; j++) { f64 x = r[bh[j]]; S += x; Sc[b1[j]] += x; Sc[b2[j]] += x; }
    for (q = 0; q < na; q++) { i32 hh = ah[q], z = smB[q]; win[hh] += W[q]; mass[hh] += S - Sc[a1[q]] - Sc[a2[q]] + (z >= 0 ? r[bh[z]] : 0); }
  }
  for (h = 0; h < ni; h++) eq[h] = mass[h] > 1e-12 ? (f32)(cm[h] * win[h] / mass[h]) : 0.5f * cm[h];
  g->stk = sv;
}

/* one river board, hands of both lists in strength order: out = cm (base + T x equity); cm = compat(i, r) if already known */
static void show1(i32 i, const f32 *R r, const Plan *P, const f32 *R cm, f32 base, f32 T, f32 *R out) {
  const Cx *X = g->cx; const u8 *R a1 = X->c1[i], *R a2 = X->c2[i], *R b1 = X->c1[1 - i], *R b2 = X->c2[1 - i]; const i16 *R sm = X->same[i];
  i32 j = 0, jl, gq, q, h, na = X->n[i], nb = X->n[1 - i]; f64 S = 0, Sc[52]; for (h = 0; h < 52; h++) Sc[h] = 0;
  for (gq = 0; gq < P->ng; gq++) {
    i32 s = P->gs[gq], e = P->gs[gq + 1];
    for (jl = P->lt[gq]; j < jl; j++) { f64 x = r[j]; S += x; Sc[b1[j]] += x; Sc[b2[j]] += x; }
    for (q = s; q < e; q++) out[q] = (f32)(S - Sc[a1[q]] - Sc[a2[q]]);
    jl = P->le[gq];
    if (jl > j) {
      for (; j < jl; j++) { f64 x = r[j]; S += x; Sc[b1[j]] += x; Sc[b2[j]] += x; }
      for (q = s; q < e; q++) { i32 z = sm[q]; out[q] = 0.5f * (out[q] + (f32)(S - Sc[a1[q]] - Sc[a2[q]]) + (z >= 0 ? r[z] : 0)); }
    }
  }
  if (cm) for (h = 0; h < na; h++) out[h] = cm[h] * base + T * out[h];
  else {
    for (; j < nb; j++) { f64 x = r[j]; S += x; Sc[b1[j]] += x; Sc[b2[j]] += x; }
    for (h = 0; h < na; h++) { i32 z = sm[h]; out[h] = (f32)(S - Sc[a1[h]] - Sc[a2[h]] + (z >= 0 ? r[z] : 0)) * base + T * out[h]; }
  }
  for (h = na; h < X->m[i]; h++) out[h] = 0;
}

/* regret matching into st [a][h]; src = regrets or strategy sums */
static void match(const f32 *R src, i32 m, i32 A, f32 *R st) {
  i32 h, a; const v128_t z = SPL(0), u = SPL(1.0f / A), one = SPL(1);
  for (h = 0; h < m; h += 4) {
    v128_t t = z;
    for (a = 0; a < A; a++) t = ADD(t, wasm_f32x4_pmax(z, LD(src + a * m + h)));
    v128_t ok = wasm_f32x4_gt(t, z), iv = wasm_f32x4_div(one, t);
    for (a = 0; a < A; a++) ST(st + a * m + h, wasm_v128_bitselect(MUL(wasm_f32x4_pmax(z, LD(src + a * m + h)), iv), u, ok));
  }
}
static void update(f32 *R reg, f32 *R sum, const f32 *R st, f32 *const *vals, const f32 *R v, const f32 *R rI, i32 m, i32 A) {
  v128_t pd = SPL(g->pd), nd = SPL(g->nd), sd = SPL(g->sd), z = SPL(0); i32 a, h, fl = g->fl;
  for (a = 0; a < A; a++) {
    f32 *R rg = reg + a * m, *R sm = sum + a * m; const f32 *R s = st + a * m, *R x = vals[a];
    for (h = 0; h < m; h += 4) {
      v128_t r0 = LD(rg + h);
      r0 = ADD(MUL(r0, wasm_v128_bitselect(pd, nd, wasm_f32x4_gt(r0, z))), SUB(LD(x + h), LD(v + h)));
      if (fl) r0 = wasm_f32x4_pmax(z, r0);
      ST(rg + h, r0); ST(sm + h, ADD(MUL(LD(sm + h), sd), MUL(LD(rI + h), LD(s + h))));
    }
  }
}

/* ---- exploit / population locks (Solver.locked, locked0, fqLocked) */
static f64 lexp(f64 x) {
  i32 k = (i32)(x * 1.4426950408889634 + (x < 0 ? -0.5 : 0.5)); f64 r = x - k * 0.6931471805599453, s = 1, t = 1; for (i32 i = 1; i < 14; i++) { t *= r / i; s += t; }
  union { u64 u; f64 d; } p; p.u = (u64)(1023 + k) << 52; return s * p.d;
}
static f64 lln(f64 x) { union { f64 d; u64 u; } p; p.d = x; f64 y = ((i32)(p.u >> 52) - 1023) * 0.6931471805599453; for (i32 i = 0; i < 6; i++) { f64 e = lexp(y); y += 2 * (x - e) / (x + e); } return y; }
static f64 fqMean(const f32 *st, const f32 *rO, i32 n, f64 sh, f64 tw) {
  f64 m = 0; for (i32 q = 0; q < n; q++) { if (!(rO[q] > 0)) continue; f64 f = st[q], s = sh * g->cx->weak[q]; m += rO[q] * (s > 0 ? f + s * (1 - f) : f * (1 + s)); } return m / tw;
}
static void shiftBy(f32 *st, i32 n, i32 m, i32 A, f64 sh) {
  for (i32 h = 0; h < n; h++) {
    f64 f = st[h], s = sh * g->cx->weak[h], nf = s > 0 ? f + s * (1 - f) : f * (1 + s), rest = 1 - f, sc = rest > 1e-9 ? (1 - nf) / rest : 0;
    st[h] = (f32)nf; for (i32 a = 1; a < A; a++) st[a * m + h] = rest > 1e-9 ? (f32)(st[a * m + h] * sc) : (f32)((1 - nf) / (A - 1));
  }
}
static void fqLocked(f32 *st, const f32 *rO, i32 n, i32 m, i32 A, f64 lor) {
  f64 tw = 0, f0 = 0; i32 h; if (lor == 0) return;
  for (h = 0; h < n; h++) { tw += rO[h]; f0 += (f64)rO[h] * st[h]; }
  if (!(tw > 0)) return;
  f0 /= tw; f64 fc = f0 < 1e-4 ? 1e-4 : f0 > 1 - 1e-4 ? 1 - 1e-4 : f0, tgt = 1 / (1 + lexp(-(lln(fc / (1 - fc)) + lor))), lo = -1, hi = 1, sh;
  if (fqMean(st, rO, n, hi, tw) <= tgt) sh = hi; else if (fqMean(st, rO, n, lo, tw) >= tgt) sh = lo;
  else { for (i32 it = 0; it < 18; it++) { f64 mid = 0.5 * (lo + hi); if (fqMean(st, rO, n, mid, tw) < tgt) lo = mid; else hi = mid; } sh = 0.5 * (lo + hi); }
  shiftBy(st, n, m, A, sh);
}
static void locked(const Lock *L, f32 *st, const f32 *rO, i32 n, i32 m, i32 A) {
  if (L->k1 == 3) { const f32 p = L->mp, q = 1 - p, *R t = L->mt; for (i32 k = 0; k < A * m; k++) st[k] = p * t[k] + q * st[k]; return; }
  if (L->k1 == 1) shiftBy(st, n, m, A, L->base); else if (L->k1 == 2) fqLocked(st, rO, n, m, A, L->lor);
  if (!L->pq) return;
  if (L->lorp != 0) fqLocked(st, rO, n, m, A, L->lorp);
  if (L->abF > 0 && L->aw > 0) {
    f64 tw = 0, f0 = 0; for (i32 q = 0; q < n; q++) { tw += rO[q]; f0 += (f64)rO[q] * st[q]; }
    if (tw > 0) { f0 /= tw; f0 = f0 < 1e-4 ? 1e-4 : f0 > 1 - 1e-4 ? 1 - 1e-4 : f0; f64 F = L->abF, d = L->aw * (lln(F / (1 - F)) - lln(f0 / (1 - f0))); if (d > 0) fqLocked(st, rO, n, m, A, d); }
  }
  if (L->rm >= 1 || A < 3) return;
  for (i32 h = 0; h < n; h++) { f32 rs = 0; for (i32 a = 2; a < A; a++) { rs += st[a * m + h]; st[a * m + h] *= L->rm; } st[m + h] += rs * (1 - L->rm); }
}

/* k4 continuation leaf (Solver.leafVals): values of the traverser's four continuations -> vals[j][h]. Lanes of X / S / Sc / Wq:
   0 = all opponent mass, 1 = its bet mass, 2 = its call mass */
static void leafK4(const Node *N, i32 i, const f32 *R rO, const f32 *R so, const f32 *R cm, f32 *const *vals) {
  char *sv = g->stk; i32 o = 1 - i, ni = g->cx->n[i], mi = g->cx->m[i], no = g->cx->n[o], mo = g->cx->m[o], h, k, q, j; const Ro *ro = N->ro;
  f32 T = N->T, Bt = N->Bt, P2 = T + 2 * Bt, base = N->base[i]; i32 cls = N->cls;
  v128_t *acc = (v128_t *)push(ni * 16), *X = (v128_t *)push(no * 16), *Wq = (v128_t *)push(ni * 16), *so4 = (v128_t *)push(no * 16), Sc[52]; f32 *ms = FA(mi);
  const v128_t z = SPL(0), one = SPL(1), half = SPL(0.5f);
  for (h = 0; h < ni; h++) acc[h] = z;
  for (h = 0; h < mi; h++) ms[h] = 0;
  for (h = 0; h < no; h++) so4[h] = wasm_f32x4_make(so[h], so[mo + h], so[2 * mo + h], so[3 * mo + h]);
  for (k = 0; k < ro->n; k++) {
    const Plan *P = ro->pl[i] + k; const i16 *R bh = P->bh, *R ah = P->ah, *R smB = P->smB; const u8 *R a1 = P->ac1, *R a2 = P->ac2, *R b1 = P->bc1, *R b2 = P->bc2;
    i32 na = P->na, nb = P->nb, jj = 0, jl, gq; const f32 *po = P->po + cls, *pi = P->pi + cls;
    for (q = 0; q < nb; q++) {
      i32 oh = bh[q]; f32 x = rO[oh]; if (x == 0) { X[q] = z; continue; }
      v128_t t = so4[oh], b = LD(po + q * 16), c = LD(po + q * 16 + 4);
      if (o == 0) c = MUL(c, SUB(one, b));
      v128_t y = MUL(t, b), w = MUL(t, c), lo = ADD(wasm_i32x4_shuffle(y, w, 0, 1, 4, 5), wasm_i32x4_shuffle(y, w, 2, 3, 6, 7)); /* y02 y13 w02 w13 */
      v128_t s = ADD(wasm_i32x4_shuffle(lo, one, 4, 0, 2, 4), wasm_i32x4_shuffle(lo, z, 4, 1, 3, 4)); /* 1 sum(y) sum(w) 1 */
      X[q] = MUL(s, SPL(x));
    }
    for (h = 0; h < 52; h++) Sc[h] = z;
    v128_t S = z;
    for (gq = 0; gq < P->ng; gq++) {
      i32 s = P->gs[gq], e = P->gs[gq + 1];
      for (jl = P->lt[gq]; jj < jl; jj++) { v128_t x = X[jj]; S = ADD(S, x); Sc[b1[jj]] = ADD(Sc[b1[jj]], x); Sc[b2[jj]] = ADD(Sc[b2[jj]], x); }
      for (q = s; q < e; q++) Wq[q] = SUB(SUB(S, Sc[a1[q]]), Sc[a2[q]]);
      jl = P->le[gq];
      if (jl > jj) {
        for (; jj < jl; jj++) { v128_t x = X[jj]; S = ADD(S, x); Sc[b1[jj]] = ADD(Sc[b1[jj]], x); Sc[b2[jj]] = ADD(Sc[b2[jj]], x); }
        for (q = s; q < e; q++) {
          v128_t c = SUB(SUB(S, Sc[a1[q]]), Sc[a2[q]]); if (smB[q] >= 0) c = ADD(c, X[smB[q]]);
          Wq[q] = MUL(half, ADD(Wq[q], c));
        }
      }
    }
    for (; jj < nb; jj++) { v128_t x = X[jj]; S = ADD(S, x); Sc[b1[jj]] = ADD(Sc[b1[jj]], x); Sc[b2[jj]] = ADD(Sc[b2[jj]], x); }
    for (q = 0; q < na; q++) {
      v128_t C = SUB(SUB(S, Sc[a1[q]]), Sc[a2[q]]), W = Wq[q]; if (smB[q] >= 0) C = ADD(C, X[smB[q]]);
      f32 W0 = LANE(W, 0), W1 = LANE(W, 1), W2 = LANE(W, 2), C0 = LANE(C, 0), C1 = LANE(C, 1), C2 = LANE(C, 2);
      f32 A0 = T * (W0 - W1), Ac1 = P2 * W1 - Bt * C1, Ac2 = P2 * W2 - Bt * C2; h = ah[q]; ms[h] += C0;
      v128_t b = LD(pi + q * 16), d = LD(pi + q * 16 + 4), nb1 = SUB(one, b), vA = SPL(A0), v1 = MUL(d, SPL(Ac1)), r;
      if (i == 0) r = ADD(MUL(nb1, ADD(vA, v1)), MUL(b, SPL(T * (C0 - C2) + Ac2)));
      else r = ADD(ADD(MUL(nb1, vA), MUL(b, SPL(T * (C0 - C1 - C2) + Ac2))), v1);
      acc[h] = ADD(acc[h], r);
    }
  }
  for (h = 0; h < ni; h++) {
    v128_t r = ms[h] > 0 ? MUL(acc[h], SPL(1 / ms[h])) : SPL(0.5f * T);
    r = MUL(SPL(cm[h]), ADD(r, SPL(base)));
    vals[0][h] = LANE(r, 0); vals[1][h] = LANE(r, 1); vals[2][h] = LANE(r, 2); vals[3][h] = LANE(r, 3);
  }
  for (j = 0; j < KL; j++) for (h = ni; h < mi; h++) vals[j][h] = 0;
  g->stk = sv;
}
/* blueprint leaf (Solver.bpLeafVals) */
static void leafBp(const Node *N, i32 i, const f32 *R rO, const f32 *R so, const f32 *R cm, f32 *const *vals) {
  char *sv = g->stk; i32 o = 1 - i, ni = g->cx->n[i], mi = g->cx->m[i], no = g->cx->n[o], mo = g->cx->m[o], B = N->B, h, j, m, b; f32 T = N->T, base = N->base[i]; f64 tot = 0;
  f32 *Mo = FA(KL * B), *W = FA(KL * B), *eq = FA(mi); const i16 *bi = N->bk[i], *bo = N->bk[o]; const f32 *D = N->D;
  for (h = 0; h < KL * B; h++) Mo[h] = 0;
  for (h = 0; h < no; h++) { f32 x = rO[h]; i32 ob = bo[h]; if (x == 0 || ob < 0) continue; tot += x; for (m = 0; m < KL; m++) Mo[m * B + ob] += x * so[m * mo + h]; }
  for (j = 0; j < KL; j++) {
    f32 *R Wj = W + j * B; for (b = 0; b < B; b++) Wj[b] = 0;
    for (m = 0; m < KL; m++) {
      const f32 *R M = Mo + m * B;
      if (i == 0) { const f32 *R d = D + (j * 4 + m) * B * B; for (h = 0; h < B; h++) { f32 a = 0; for (b = 0; b < B; b++) a += d[h * B + b] * M[b]; Wj[h] += a; } }
      else { const f32 *R d = D + (m * 4 + j) * B * B; for (b = 0; b < B; b++) { f32 x = M[b]; if (x != 0) for (h = 0; h < B; h++) Wj[h] -= d[b * B + h] * x; } }
    }
  }
  share(i, rO, N->ro, cm, eq);
  f32 c = tot > 0 ? (f32)(T / tot) : 0;
  for (j = 0; j < KL; j++) { for (h = 0; h < ni; h++) { i32 bb = bi[h]; vals[j][h] = base * cm[h] + T * eq[h] + (bb >= 0 ? c * cm[h] * W[j * B + bb] : 0); } for (; h < mi; h++) vals[j][h] = 0; }
  g->stk = sv;
}

static void gmix(f32 *st, i32 n, i32 m) { for (i32 h = 0; h < n; h++) { f32 e = g->pg * g->ge[h] + (1 - g->pg) * st[m + h]; st[m + h] = e; st[h] = 1 - e; } }
/* mode 0 = CFR pass for player i (updates), 1 = best response of i to the average strategy, 2 = both average */
static void walk(const Node *N, i32 i, const f32 *R rI, const f32 *R rO, f32 *R out, i32 mode, const f32 *cm0) {
  char *sv = g->stk; i32 mi = g->cx->m[i], ni = g->cx->n[i], h, a, t = N->t;
  if (t == FOLD) { f32 v = N->base[i] + (N->w == i ? N->T : 0); if (cm0) { for (h = 0; h < mi; h++) out[h] = cm0[h] * v; return; } compat(i, rO, out); for (h = 0; h < mi; h++) out[h] *= v; return; }
  if (t == SHOW) {
    if (N->ro->n == 1 && !N->ro->E) { show1(i, rO, N->ro->pl[i], cm0, N->base[i], N->T, out); return; }
    f32 *cm = (f32 *)cm0, *R eq = FA(mi), b = N->base[i], T = N->T; if (!cm) { cm = FA(mi); compat(i, rO, cm); }
    share(i, rO, N->ro, cm, eq);
    for (h = 0; h < mi; h++) out[h] = cm[h] * b + T * eq[h];
    g->stk = sv; return;
  }
  if (t == OPT) {
    if (i == g->gp) { compat(i, rO, out); for (h = 0; h < ni; h++) out[h] *= g->alt[h]; }
    else { i32 no = g->cx->n[g->gp]; f32 *r2 = FA(g->cx->m[g->gp]); for (h = 0; h < no; h++) r2[h] = rO[h] * (g->pot - g->alt[h]); compat(i, r2, out); }
    g->stk = sv; return;
  }
  if (t == LEAF) {
    i32 o = 1 - i; f32 *cm = (f32 *)cm0, *so = FA(KL * g->cx->m[o]), *vb = FA(KL * mi), *vals[KL]; for (a = 0; a < KL; a++) vals[a] = vb + a * mi;
    if (!cm) { cm = FA(mi); compat(i, rO, cm); }
    match(mode ? N->lsum[o] : N->lreg[o], g->cx->m[o], KL, so);
    if (N->D) leafBp(N, i, rO, so, cm, vals); else leafK4(N, i, rO, so, cm, vals);
    if (mode == 1) { for (h = 0; h < mi; h++) { f32 x = vals[0][h]; for (a = 1; a < KL; a++) if (vals[a][h] > x) x = vals[a][h]; out[h] = x; } g->stk = sv; return; }
    f32 *st = FA(KL * mi); match(mode ? N->lsum[i] : N->lreg[i], mi, KL, st);
    for (h = 0; h < mi; h++) out[h] = st[h] * vals[0][h] + st[mi + h] * vals[1][h] + st[2 * mi + h] * vals[2][h] + st[3 * mi + h] * vals[3][h];
    if (!mode) update(N->lreg[i], N->lsum[i], st, vals, out, rI, mi, KL);
    g->stk = sv; return;
  }
  if (t == CHANCE) {
    i32 o = 1 - i, c, k; f32 *R rI2 = mode ? 0 : FA(mi), *R rO2 = FA(g->cx->m[o]), *R v = FA(mi), w = N->cw; Cx *up = g->cx;
    for (h = 0; h < mi; h++) out[h] = 0;
    for (c = 0; c < N->nc; c++) {
      const Node *K = N->kids[c]; Cx *X = K->cx; const i16 *R xi = X->ix[i], *R xo = X->ix[o]; i32 a1 = X->n[i], a2 = X->n[o], m1 = X->m[i], m2 = X->m[o]; f32 any = 0;
      for (k = 0; k < a2; k++) any += rO2[k] = rO[xo[k]];
      for (; k < m2; k++) rO2[k] = 0;
      if (any == 0) continue;
      if (!mode) { for (k = 0; k < a1; k++) rI2[k] = rI[xi[k]]; for (; k < m1; k++) rI2[k] = 0; }
      g->cx = X; walk(K, i, rI2, rO2, v, mode, 0); g->cx = up;
      for (k = 0; k < a1; k++) out[xi[k]] += w * v[k];
    }
    g->stk = sv; return;
  }
  i32 p = N->p, A = N->A, n = g->cx->n[p], m = g->cx->m[p]; f32 *st = FA(A * m);
  if (N->fix) { for (h = 0; h < A * m; h++) st[h] = N->fix[h]; } else if (!(mode == 1 && p == i)) match(mode ? N->sum : N->reg, m, A, st);
  if (p == i) {
    if (!cm0) for (a = 0; a < A; a++) { i32 kt = N->kids[a]->t; if (kt == FOLD || kt == SHOW || kt == LEAF) { f32 *c = FA(mi); compat(i, rO, c); cm0 = c; break; } } /* shared by the terminal children */
    if (mode == 1 && !N->fix) {
      f32 *R v = FA(m); walk(N->kids[0], i, 0, rO, out, 1, cm0);
      for (a = 1; a < A; a++) { walk(N->kids[a], i, 0, rO, v, 1, cm0); for (h = 0; h < m; h++) out[h] = v[h] > out[h] ? v[h] : out[h]; }
      g->stk = sv; return;
    }
    if (t == GADGET && g->ge && !mode) gmix(st, n, m);
    f32 *vb = FA(A * m), **vals = (f32 **)push(A * 4), *R ri = mode ? 0 : FA(m); for (a = 0; a < A; a++) vals[a] = vb + a * m;
    for (a = 0; a < A; a++) { const f32 *R s = st + a * m; if (!mode) for (h = 0; h < m; h++) ri[h] = rI[h] * s[h]; walk(N->kids[a], i, ri, rO, vals[a], mode, cm0); }
    { const f32 *R x = vals[0]; for (h = 0; h < m; h++) out[h] = st[h] * x[h]; }
    for (a = 1; a < A; a++) { const f32 *R s = st + a * m, *R x = vals[a]; for (h = 0; h < m; h++) out[h] += s[h] * x[h]; }
    if (!mode && !N->fix) update(N->reg, N->sum, st, vals, out, rI, m, A);
    g->stk = sv; return;
  }
  if (N->lk && g->useLock && !N->fix) locked(N->lk, st, rO, n, m, A);
  if (t == GADGET && g->ge && !mode) gmix(st, n, m);
  f32 *ro = FA(m), *R v = FA(mi); for (h = 0; h < mi; h++) out[h] = 0;
  for (a = 0; a < A; a++) {
    const f32 *s = st + a * m; v128_t any = SPL(0);
    for (h = 0; h < m; h += 4) { v128_t x = MUL(LD(rO + h), LD(s + h)); any = wasm_v128_or(any, x); ST(ro + h, x); }
    if (!wasm_v128_any_true(any)) continue;
    walk(N->kids[a], i, rI, ro, v, mode, 0); for (h = 0; h < mi; h++) out[h] += v[h];
  }
  g->stk = sv;
}
EX("run") void run(const Node *N, i32 i, const f32 *rI, const f32 *rO, f32 *out, i32 mode) { walk(N, i, rI, rO, out, mode, 0); }

/* ---- hand evaluation (same scores as js/core/evaluator.js) and the pooled equity matrix over many run-outs */
static u32 top(u32 m, i32 k, i32 sh) { u32 out = 0; while (k-- > 0 && m) { i32 r = 31 - __builtin_clz(m); out |= (u32)r << sh; sh -= 4; m &= ~(1u << r); } return out; }
static i32 strt(u32 m) { u32 s = m & (m << 1) & (m << 2) & (m << 3) & (m << 4); if (s) return 31 - __builtin_clz(s); return (m & 0x100f) == 0x100f ? 3 : -1; }
typedef struct { u32 m1, m2, m3, m4, sm[4]; } Bd;
static inline void addc(Bd *b, i32 c) { u32 x = 1u << (c >> 2); b->m4 |= b->m3 & x; b->m3 |= b->m2 & x; b->m2 |= b->m1 & x; b->m1 |= x; b->sm[c & 3] |= x; }
static u32 eval7(const Bd *bd, i32 c1, i32 c2) {
  Bd b = *bd; addc(&b, c1); addc(&b, c2); i32 s, f = -1, r; for (s = 0; s < 4; s++) if (__builtin_popcount(b.sm[s]) >= 5) f = s;
  if (f >= 0 && (r = strt(b.sm[f])) >= 0) return 8u << 20 | (u32)r << 16;
  if (b.m4) { r = 31 - __builtin_clz(b.m4); return 7u << 20 | (u32)r << 16 | top(b.m1 & ~(1u << r), 1, 12); }
  if (b.m3) { r = 31 - __builtin_clz(b.m3); u32 q = b.m2 & ~(1u << r); if (q) return 6u << 20 | (u32)r << 16 | (u32)(31 - __builtin_clz(q)) << 12; }
  if (f >= 0) return 5u << 20 | top(b.sm[f], 5, 16);
  if ((r = strt(b.m1)) >= 0) return 4u << 20 | (u32)r << 16;
  if (b.m3) { r = 31 - __builtin_clz(b.m3); return 3u << 20 | (u32)r << 16 | top(b.m1 & ~(1u << r), 2, 12); }
  if (b.m2) {
    r = 31 - __builtin_clz(b.m2); u32 q = b.m2 & ~(1u << r);
    if (q) { i32 r2 = 31 - __builtin_clz(q); return 2u << 20 | (u32)r << 16 | (u32)r2 << 12 | top(b.m1 & ~(1u << r) & ~(1u << r2), 1, 8); }
    return 1u << 20 | (u32)r << 16 | top(b.m1 & ~(1u << r), 3, 12);
  }
  return top(b.m1, 5, 16);
}
/* scores of n hands (cards c1, c2) on a 5-card board; -1 = the hand touches the board */
EX("evals") void evals(const u8 *bc, const u8 *c1, const u8 *c2, i32 n, i32 *out) {
  Bd b = { 0 }; u64 dead = 0; for (i32 i = 0; i < 5; i++) { addc(&b, bc[i]); dead |= 1ull << bc[i]; }
  for (i32 h = 0; h < n; h++) out[h] = ((dead >> c1[h] | dead >> c2[h]) & 1) ? -1 : (i32)eval7(&b, c1[h], c2[h]);
}
static i32 lbound(const i32 *ds, i32 nd, i32 x) { i32 lo = 0; while (lo < nd) { i32 md = (lo + nd) >> 1; if (ds[md] < x) lo = md + 1; else nd = md; } return lo; }
/* nb boards of 5 cards (bds): E[h0][h1] = number of run-outs hand h0 wins + half the ties; M (if given) = run-outs alive for
   the pair. tmp needs 32 (n0 + n1) + 4 n0 (n1 + 8) + 256 bytes. Pairs that share a card get 0. */
EX("eqmat") void eqmat(const u8 *bds, i32 nb, f32 *E, f32 *M, char *tmp) {
  i32 n0 = g->cx->n[0], n1 = g->cx->n[1], m1 = g->cx->m[1], m8 = (m1 + 7) & ~7, h, o, k, i, nq = n0 * m8;
#define AL(p) ((void *)(((i32)(p) + 15) & ~15))
  i32 *r0 = (i32 *)tmp, *r1 = r0 + n0, *ds = r1 + n1; i16 *s0 = (i16 *)(ds + n0 + n1), *s1 = AL(s0 + n0), *al = s1 + m8, *Q = AL(al + m8), *Al = Q + nq;
  for (h = 0; h < nq; h++) Q[h] = 0;
  if (M) for (h = 0; h < nq; h++) Al[h] = 0;
  for (k = 0; k < nb; k++) {
    i32 nd = 0; evals(bds + 5 * k, g->cx->c1[0], g->cx->c2[0], n0, r0); evals(bds + 5 * k, g->cx->c1[1], g->cx->c2[1], n1, r1);
    /* dense 16-bit ranks so that 8 pairs are compared at once */
    for (h = 0; h < n0 + n1; h++) { i32 x = r0[h]; if (x < 0) continue; i32 lo = lbound(ds, nd, x); if (lo < nd && ds[lo] == x) continue; for (o = nd; o > lo; o--) ds[o] = ds[o - 1]; ds[lo] = x; nd++; }
    for (h = 0; h < n0; h++) s0[h] = r0[h] < 0 ? -1 : (i16)lbound(ds, nd, r0[h]);
    for (h = 0; h < n1; h++) s1[h] = r1[h] < 0 ? 32767 : (i16)lbound(ds, nd, r1[h]);
    for (; h < m8; h++) s1[h] = 32767;
    if (M) for (h = 0; h < m8; h++) al[h] = s1[h] != 32767;
    for (h = 0; h < n0; h++) {
      if (s0[h] < 0) continue;
      v128_t x = wasm_i16x8_splat(s0[h]); i16 *R q = Q + h * m8;
      for (o = 0; o < m8; o += 8) { v128_t y = LD(s1 + o); ST(q + o, wasm_i16x8_sub(wasm_i16x8_sub(LD(q + o), wasm_i16x8_gt(x, y)), wasm_i16x8_ge(x, y))); }
      if (M) { i16 *R zz = Al + h * m8; for (o = 0; o < m8; o += 8) ST(zz + o, wasm_i16x8_add(LD(zz + o), LD(al + o))); }
    }
  }
  for (h = 0; h < n0; h++) {
    i32 a = g->cx->c1[0][h], b = g->cx->c2[0][h]; f32 *R e = E + h * m1; const i16 *R q = Q + h * m8, *R z = Al + h * m8;
    for (o = 0; o < m1; o++) e[o] = 0.5f * q[o];
    if (M) for (o = 0; o < m1; o++) M[h * m1 + o] = z[o];
    for (o = 0; o < n1; o++) { i32 c = g->cx->c1[1][o], d = g->cx->c2[1][o]; if (a == c || a == d || b == c || b == d) { e[o] = 0; if (M) M[h * m1 + o] = 0; } }
  }
}
