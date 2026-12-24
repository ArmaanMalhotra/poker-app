/* Reference solver for heads-up postflop spots (branch v3-postflop). Reads spots written by postspots.js on stdin.
   cc -O3 -ffast-math -march=native -o refsolve refsolve.c ; refsolve it=250 lockit=80 rivers=10 [dump=leaf.bin] [evh=1] < spots.txt
   Each spot = the street-root game of one street exactly as js/ai/solver.js builds it (same bet menu, so strategies can
   be compared action by action). Where that tree ends its street with chips behind, this program continues with every
   turn card and every (or a stratified sample of) river card(s), full betting on each, solved with discounted CFR (alpha
   1.5, beta 0, gamma 2). All-ins before the river use exact equities over all run-outs.
   Output per spot: 'S' reference exploitability; 'N' per recorded node: reference and candidate frequencies and the
   candidate's EV loss (its mix vs the best action, against the reference opponent); 'G' per candidate and player: the
   guaranteed value lost when that player's street nodes are locked to the candidate and the rest is re-solved. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#define MH 420
#define MAXA 8
typedef struct Node { char t; signed char p; unsigned char na; short fw; int ctx, rc, id; float b[2], s[2], pc; struct Node **k; int *cards; float w; float *reg, *sum, *fix; float act[MAXA]; } Node;
static int IT = 250, LIT = 80, NR = 10, EVH = 0; static float TB[4] = {0.5f, 1.0f}, RB[4] = {0.5f, 1.0f}; static int NTB = 2, NRB = 2; static float JAM = 2.5f; static int MAXR = 2;
static int n[2], c1[2][MH], c2[2][MH], cmb[2][MH], same[2][MH]; static float w0[2][MH];
static int board[5], nb; static float S0[2], potRoot, BB;
static int autoSt = 0; static float EPS = 1e-7f; /* reach below which a subtree is skipped */ static Node *root; static long nnodes, nact, memf; static int nid; static Node *byid[4096];
static char *pool; static size_t poolUsed, poolCap;
static void *al(size_t z) { z = (z + 63) & ~(size_t)63; if (poolUsed + z > poolCap) { fprintf(stderr, "pool exhausted %zu\n", poolUsed); exit(3); } void *r = pool + poolUsed; poolUsed += z; return r; }
/* ---- evaluator (same ordering as js/core/evaluator.js) */
static signed char SH[8192];
static int ev7(const int *c) {
  int cnt[13] = {0}, sm[4] = {0}, sc[4] = {0}, rm = 0, i, r, fs = -1;
  for (i = 0; i < 7; i++) { r = c[i] >> 2; int s = c[i] & 3; cnt[r]++; rm |= 1 << r; sm[s] |= 1 << r; sc[s]++; }
  for (i = 0; i < 4; i++) if (sc[i] >= 5) fs = i;
  #define TOP(mask, k, sh) ({ int _o = 0, _k = (k), _s = (sh); for (int _r = 12; _r >= 0 && _k > 0; _r--) if ((mask) >> _r & 1) { _o |= _r << _s; _s -= 4; _k--; } _o; })
  if (fs >= 0 && SH[sm[fs]] >= 0) return (8 << 20) | (SH[sm[fs]] << 16);
  int q = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
  for (r = 12; r >= 0; r--) { if (cnt[r] == 4) q = r; else if (cnt[r] == 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; } else if (cnt[r] == 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; } }
  if (q >= 0) return (7 << 20) | (q << 16) | TOP(rm & ~(1 << q), 1, 12);
  if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return (6 << 20) | (t1 << 16) | ((t2 > p1 ? t2 : p1) << 12);
  if (fs >= 0) return (5 << 20) | TOP(sm[fs], 5, 16);
  if (SH[rm] >= 0) return (4 << 20) | (SH[rm] << 16);
  if (t1 >= 0) return (3 << 20) | (t1 << 16) | TOP(rm & ~(1 << t1), 2, 12);
  if (p1 >= 0 && p2 >= 0) return (2 << 20) | (p1 << 16) | (p2 << 12) | TOP(rm & ~(1 << p1) & ~(1 << p2), 1, 8);
  if (p1 >= 0) return (1 << 20) | (p1 << 16) | TOP(rm & ~(1 << p1), 3, 12);
  return TOP(rm, 5, 16);
}
/* ---- showdown contexts */
typedef struct { int m[2], ng[2]; short *h[2]; unsigned char *a[2], *b[2]; short *sm[2], *gs[2], *lt[2], *le[2]; } RC; /* per player: valid hands sorted by rank, their cards, the same combo's opponent hand, rank groups and the opponent block below / tied */
static RC *rcs; static int nrc;
static int cmpk(const void *a, const void *b) { long x = *(const long *)a, y = *(const long *)b; return x < y ? -1 : x > y; }
static int newRC(const int *b5) {
  RC *R = &rcs[nrc]; int c[7]; long keys[MH]; int rk[2][MH];
  for (int i = 0; i < 5; i++) c[i] = b5[i];
  for (int p = 0; p < 2; p++) {
    int m = 0;
    for (int h = 0; h < n[p]; h++) { int bl = 0; for (int i = 0; i < 5; i++) if (c1[p][h] == b5[i] || c2[p][h] == b5[i]) bl = 1; if (bl) continue; c[5] = c1[p][h]; c[6] = c2[p][h]; keys[m++] = ((long)ev7(c) << 12) | h; }
    qsort(keys, m, sizeof(long), cmpk);
    R->m[p] = m; R->h[p] = al(m * sizeof(short)); R->a[p] = al(m); R->b[p] = al(m); R->sm[p] = al(m * sizeof(short));
    for (int j = 0; j < m; j++) { int h = keys[j] & 4095; R->h[p][j] = h; rk[p][j] = (int)(keys[j] >> 12); R->a[p][j] = c1[p][h]; R->b[p][j] = c2[p][h]; R->sm[p][j] = same[p][h]; }
  }
  for (int p = 0; p < 2; p++) { int o = 1 - p, m = R->m[p], g = 0, j = 0, ng = 0; short gs[MH + 1], lt[MH], le[MH];
    while (g < m) { int k = rk[p][g]; gs[ng] = g; while (g < m && rk[p][g] == k) g++; while (j < R->m[o] && rk[o][j] < k) j++; lt[ng] = j; while (j < R->m[o] && rk[o][j] == k) j++; le[ng++] = j; }
    gs[ng] = m; R->ng[p] = ng; R->gs[p] = al((ng + 1) * 2); memcpy(R->gs[p], gs, (ng + 1) * 2); R->lt[p] = al(ng * 2 + 2); memcpy(R->lt[p], lt, ng * 2); R->le[p] = al(ng * 2 + 2); memcpy(R->le[p], le, ng * 2); }
  return nrc++;
}
static float **EQM; /* [ctx] n0*n1 equity of player 0 x compat; ctx 0 = root board, 1+card = root board + that card (flop spots) */
static void rankAll(const int *b5, int rk[2][MH]) { int c[7]; for (int i = 0; i < 5; i++) c[i] = b5[i]; for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) { int bl = 0; for (int i = 0; i < 5; i++) if (c1[p][h] == b5[i] || c2[p][h] == b5[i]) bl = 1; if (bl) { rk[p][h] = -1; continue; } c[5] = c1[p][h]; c[6] = c2[p][h]; rk[p][h] = ev7(c); } }
static void addBoard(float *M, const int *b5) {
  static int rk[2][MH]; rankAll(b5, rk);
  for (int a = 0; a < n[0]; a++) { int x = rk[0][a]; if (x < 0) continue; float *m = M + a * n[1]; int *y = rk[1]; for (int b = 0; b < n[1]; b++) m[b] += y[b] < 0 ? 0.f : (x > y[b] ? 1.f : x == y[b] ? 0.5f : 0.f); }
}
static void finM(float *M, float runs) { for (int a = 0; a < n[0]; a++) for (int b = 0; b < n[1]; b++) { int cl = c1[0][a] == c1[1][b] || c1[0][a] == c2[1][b] || c2[0][a] == c1[1][b] || c2[0][a] == c2[1][b]; M[a * n[1] + b] = cl ? 0 : M[a * n[1] + b] / runs; } }
static void buildEq(void) {
  EQM = al(53 * sizeof(float *)); memset(EQM, 0, 53 * sizeof(float *));
  int b[5], dead[52] = {0}; for (int i = 0; i < nb; i++) { b[i] = board[i]; dead[b[i]] = 1; }
  size_t z = n[0] * n[1] * sizeof(float);
  if (nb == 5) return;
  EQM[0] = al(z); memset(EQM[0], 0, z);
  if (nb == 4) { for (int r = 0; r < 52; r++) if (!dead[r]) { b[4] = r; addBoard(EQM[0], b); } finM(EQM[0], 44); return; }
  for (int t = 0; t < 52; t++) { if (dead[t]) continue; b[3] = t; float *M = EQM[1 + t] = al(z); memset(M, 0, z);
    for (int r = 0; r < 52; r++) if (!dead[r] && r != t) { b[4] = r; addBoard(M, b); }
    for (long q = 0; q < (long)n[0] * n[1]; q++) EQM[0][q] += M[q];
    finM(M, 44); }
  finM(EQM[0], 45 * 44);
}
/* ---- tree */
static float rnd5(float x) { return floorf(x / 5 + 0.5f) * 5; }
static int rivSel[52][52], nRiv[52]; /* selected rivers per turn card (index 0 for turn spots) */
static int rcOf[52][52];
static Node *nn(char t, int p, const float *b, const float *s, float pc) { Node *x = al(sizeof(Node)); memset(x, 0, sizeof *x); x->t = t; x->p = p; x->b[0] = b[0]; x->b[1] = b[1]; x->s[0] = s[0]; x->s[1] = s[1]; x->pc = pc; x->id = -1; nnodes++; return x; }
static Node *mark(Node *x, int st) { if (st == autoSt) { x->id = nid; byid[nid++] = x; } return x; } /* number the root street's nodes of an AUTO tree */
static Node *street(int st, int turn, int riv, int p, const float *b, const float *s, float pc, float lr, int raises, int checked);
static Node *endSt(int st, int turn, int riv, const float *b, const float *s, float pc) {
  if (st == 3) { Node *x = nn('s', -1, b, s, pc); x->rc = nb == 5 ? 0 : rcOf[turn][riv]; return x; }
  if (s[0] <= 0 || s[1] <= 0) { Node *x = mark(nn('e', -1, b, s, pc), st); x->ctx = st == 1 || nb == 4 ? 0 : 1 + turn; return x; }
  Node *x = mark(nn('c', -1, b, s, pc), st); float z[2] = {0, 0}, pc2 = pc + b[0] + b[1];
  if (st == 1) { int dead[52] = {0}, m = 0; for (int i = 0; i < 3; i++) dead[board[i]] = 1; x->k = al(49 * sizeof(Node *)); x->cards = al(49 * sizeof(int));
    for (int t = 0; t < 52; t++) if (!dead[t]) { x->cards[m] = t; x->k[m++] = street(2, t, -1, 0, z, s, pc2, 0, 0, 0); } x->na = m; x->w = 1.f / 45; }
  else { int ti = nb == 4 ? board[3] : turn, m = nRiv[ti]; x->k = al(m * sizeof(Node *)); x->cards = al(m * sizeof(int));
    for (int j = 0; j < m; j++) { int r = rivSel[ti][j]; x->cards[j] = r; x->k[j] = street(3, ti, r, 0, z, s, pc2, 0, 0, 0); } x->na = m; x->w = 48.f / (m * 44.f); }
  return x;
}
static Node *street(int st, int turn, int riv, int p, const float *b, const float *s, float pc, float lr, int raises, int checked) {
  Node *x = mark(nn('a', p, b, s, pc), st), *ks[MAXA]; int o = 1 - p, na = 0; float cur = fmaxf(b[0], b[1]), toCall = cur - b[p], pot = pc + b[0] + b[1], cap = fminf(b[p] + s[p], fmaxf(b[o] + s[o], cur));
  if (toCall > 0) {
    Node *f = mark(nn('f', -1, b, s, pc), st); f->fw = o; ks[na++] = f;
    float ca = fminf(toCall, s[p]), b2[2] = {b[0], b[1]}, s2[2] = {s[0], s[1]}; b2[p] += ca; s2[p] -= ca; x->act[na] = b2[p]; ks[na++] = endSt(st, turn, riv, b2, s2, pc);
  } else ks[na++] = checked ? endSt(st, turn, riv, b, s, pc) : street(st, turn, riv, o, b, s, pc, lr, raises, 1);
  if (s[p] > toCall && s[o] > 0 && raises <= MAXR) {
    float tos[8], seen[8]; int nt = 0, ns = 0; float minTo = cur == 0 ? BB : cur + fmaxf(lr, BB);
    if (raises < MAXR) { const float *L = st == 2 ? TB : RB; int nl = cur == 0 ? (st == 2 ? NTB : NRB) : 1; for (int j = 0; j < nl; j++) { float to = cur == 0 ? rnd5(L[j] * pot) : rnd5(3 * cur); if (to < minTo) to = minTo; if (to >= 0.67f * cap) to = cap; tos[nt++] = to; } }
    if (cap - cur <= JAM * (pot + toCall) || raises >= 1) tos[nt++] = cap;
    for (int j = 0; j < nt; j++) { float to = fminf(tos[j], cap); int dup = to <= cur; for (int q = 0; q < ns; q++) if (seen[q] == to) dup = 1; if (dup || (to < minTo && to < cap)) continue; seen[ns++] = to;
      float b2[2] = {b[0], b[1]}, s2[2] = {s[0], s[1]}; s2[p] -= to - b[p]; b2[p] = to; x->act[na] = to; ks[na++] = street(st, turn, riv, o, b2, s2, pc, fmaxf(lr, to - cur), raises + 1, 0); }
  }
  x->na = na; x->k = al(na * sizeof(Node *)); memcpy(x->k, ks, na * sizeof(Node *)); return x;
}
static void alloc(Node *x) {
  if (x->t == 'a') { size_t z = (size_t)n[x->p] * x->na * sizeof(float); x->reg = al(z); x->sum = al(z); memset(x->reg, 0, z); memset(x->sum, 0, z); nact++; memf += 2 * z; }
  if (x->k) for (int i = 0; i < x->na; i++) alloc(x->k[i]);
}
/* ---- values */
static float stk[4000000]; static int sp;
static float *tmp(int m) { float *r = stk + sp; sp += (m + 15) & ~15; if (sp > 3900000) { fprintf(stderr, "stack\n"); exit(4); } return r; }
static void compat(int i, const float *ro, float *cm) {
  float Sc[52] = {0}, S = 0; int o = 1 - i; for (int h = 0; h < n[o]; h++) { float x = ro[h]; S += x; Sc[c1[o][h]] += x; Sc[c2[o][h]] += x; }
  for (int h = 0; h < n[i]; h++) cm[h] = S - Sc[c1[i][h]] - Sc[c2[i][h]] + (same[i][h] >= 0 ? ro[same[i][h]] : 0);
}
static void terminal(Node *x, int i, const float *ro, float *out) {
  float T = x->pc + x->b[0] + x->b[1], base = x->s[i] - S0[i]; int m = n[i];
  if (x->t == 'f') { float v = base + (x->fw == i ? T : 0); compat(i, ro, out); for (int h = 0; h < m; h++) out[h] *= v; return; }
  if (x->t == 'e') {
    float *M = EQM[x->ctx]; compat(i, ro, out); 
    if (i == 0) for (int a = 0; a < n[0]; a++) { float s = 0; const float *r = M + a * n[1]; for (int b = 0; b < n[1]; b++) s += r[b] * ro[b]; out[a] = base * out[a] + T * s; }
    else { float ac[MH] = {0}; for (int a = 0; a < n[0]; a++) { float q = ro[a]; if (q == 0) continue; const float *r = M + a * n[1]; for (int b = 0; b < n[1]; b++) ac[b] += q * r[b]; } for (int b = 0; b < m; b++) out[b] = base * out[b] + T * (out[b] - ac[b]); }
    return;
  }
  RC *R = &rcs[x->rc]; int o = 1 - i, na = R->m[i], no = R->m[o], ng = R->ng[i], j = 0; const short *ah = R->h[i], *bh = R->h[o], *sm = R->sm[i], *gs = R->gs[i], *lt = R->lt[i], *le = R->le[i];
  const unsigned char *a1 = R->a[i], *a2 = R->b[i], *b1 = R->a[o], *b2 = R->b[o]; float Sc[52] = {0}, S = 0, W[MH]; memset(out, 0, m * sizeof(float));
  #define PUSH(e) for (; j < (e); j++) { float v = ro[bh[j]]; if (v != 0) { S += v; Sc[b1[j]] += v; Sc[b2[j]] += v; } }
  for (int g = 0; g < ng; g++) { int g1 = gs[g], g2 = gs[g + 1]; PUSH(lt[g]); for (int q = g1; q < g2; q++) W[q] = S - Sc[a1[q]] - Sc[a2[q]];
    if (le[g] > j) { PUSH(le[g]); for (int q = g1; q < g2; q++) { float l = S - Sc[a1[q]] - Sc[a2[q]] + (sm[q] >= 0 ? ro[sm[q]] : 0); W[q] += 0.5f * (l - W[q]); } } }
  PUSH(no);
  for (int q = 0; q < na; q++) out[ah[q]] = base * (S - Sc[a1[q]] - Sc[a2[q]] + (sm[q] >= 0 ? ro[sm[q]] : 0)) + T * W[q];
}
static void strat(Node *x, const float *src, float *st) {
  int m = n[x->p], A = x->na; float tot[MH] = {0};
  for (int a = 0; a < A; a++) for (int h = 0; h < m; h++) { float v = src[a * m + h]; v = v > 0 ? v : 0; st[a * m + h] = v; tot[h] += v; }
  float u = 1.f / A; for (int h = 0; h < m; h++) tot[h] = tot[h] > 1e-30f ? 1 / tot[h] : 0;
  for (int a = 0; a < A; a++) for (int h = 0; h < m; h++) st[a * m + h] = tot[h] > 0 ? st[a * m + h] * tot[h] : u;
}
static float pd, sd; /* discounts of this iteration */
/* mode 0 cfr (updates), 1 best response of i, 2 both average */
static void walk(Node *x, int i, const float *ri, const float *ro, float *out, int mode) {
  int m = n[i], sp0 = sp;
  if (x->t == 'c') {
    memset(out, 0, m * sizeof(float)); int o = 1 - i; float *r2 = tmp(n[o]), *q2 = tmp(m), *v = tmp(m);
    for (int c = 0; c < x->na; c++) { int cd = x->cards[c]; float any = 0;
      for (int h = 0; h < n[o]; h++) { r2[h] = (c1[o][h] == cd || c2[o][h] == cd) ? 0 : ro[h]; any += r2[h]; }
      if (any <= EPS) continue;
      if (!mode) for (int h = 0; h < m; h++) q2[h] = (c1[i][h] == cd || c2[i][h] == cd) ? 0 : ri[h];
      walk(x->k[c], i, q2, r2, v, mode);
      for (int h = 0; h < m; h++) out[h] += (c1[i][h] == cd || c2[i][h] == cd) ? 0 : x->w * v[h]; }
    sp = sp0; return;
  }
  if (x->t != 'a') { terminal(x, i, ro, out); return; }
  int p = x->p, A = x->na, np = n[p]; float *st = tmp(np * A);
  if (x->fix) memcpy(st, x->fix, np * A * sizeof(float)); else if (!(mode == 1 && p == i)) strat(x, mode ? x->sum : x->reg, st);
  if (p == i) {
    float *v = tmp(m * A), *r2 = tmp(m); memset(out, 0, m * sizeof(float));
    for (int a = 0; a < A; a++) { if (!mode) for (int h = 0; h < m; h++) r2[h] = ri[h] * st[a * m + h]; walk(x->k[a], i, r2, ro, v + a * m, mode); }
    if (mode == 1 && !x->fix) { memcpy(out, v, m * sizeof(float)); for (int a = 1; a < A; a++) for (int h = 0; h < m; h++) out[h] = fmaxf(out[h], v[a * m + h]); }
    else for (int a = 0; a < A; a++) for (int h = 0; h < m; h++) out[h] += st[a * m + h] * v[a * m + h];
    if (!mode && !x->fix) for (int a = 0; a < A; a++) { float *rg = x->reg + a * m, *su = x->sum + a * m, *va = v + a * m, *sa = st + a * m; for (int h = 0; h < m; h++) { float r = rg[h]; rg[h] = (r > 0 ? r * pd : r * 0.5f) + va[h] - out[h]; su[h] = su[h] * sd + ri[h] * sa[h]; } }
  } else {
    float *r2 = tmp(np), *v = tmp(m); memset(out, 0, m * sizeof(float));
    for (int a = 0; a < A; a++) { float any = 0; for (int h = 0; h < np; h++) { r2[h] = ro[h] * st[a * np + h]; any += r2[h]; } if (any <= EPS) continue; walk(x->k[a], i, ri, r2, v, mode); for (int h = 0; h < m; h++) out[h] += v[h]; }
  }
  sp = sp0;
}
static void run(int its, int t0) { float v[MH]; for (int t = t0 + 1; t <= t0 + its; t++) { double q = pow(t, 1.5); pd = q / (q + 1); sd = (float)(t / (t + 1.0)); sd *= sd; for (int i = 0; i < 2; i++) walk(root, i, w0[i], w0[1 - i], v, 0); } }
static double mass(void) { float cm[MH]; compat(0, w0[1], cm); double m = 0; for (int h = 0; h < n[0]; h++) m += w0[0][h] * cm[h]; return m; }
static double value(int i, int mode) { float v[MH]; walk(root, i, w0[i], w0[1 - i], v, mode); double s = 0; for (int h = 0; h < n[i]; h++) s += w0[i][h] * v[h]; return s / mass(); }
/* ---- input */
static Node *readTree(void) {
  
  char t; int p, na, fw; float b[2], s[2], pc; if (scanf(" N %c %d %d %f %f %f %f %f %d", &t, &p, &na, &b[0], &b[1], &s[0], &s[1], &pc, &fw) != 9) { fprintf(stderr, "bad node\n"); exit(2); }
  float act[MAXA] = {0}; for (int a = 0; a < na; a++) scanf("%f", &act[a]);
  int id = nid++;
  if (t == 'f') { Node *x = nn('f', -1, b, s, pc); x->fw = fw; x->id = id; byid[id] = x; return x; }
  if (t == 's') { Node *x = endSt(nb - 2, -1, -1, b, s, pc); x->id = id; byid[id] = x; return x; }
  Node *x = nn('a', p, b, s, pc); x->id = id; byid[id] = x; x->na = na; memcpy(x->act, act, sizeof act); x->k = al(na * sizeof(Node *)); for (int a = 0; a < na; a++) x->k[a] = readTree(); return x;
}
/* avg reach at every root-street node */
static float *RCH[4096][2];
static void reach(Node *x) { if (x->t != 'a') return; int p = x->p, m = n[p]; float *st = al(m * x->na * sizeof(float)); strat(x, x->sum, st);
  for (int a = 0; a < x->na; a++) { Node *k = x->k[a]; if (k->id < 0) continue; RCH[k->id][1 - p] = RCH[x->id][1 - p]; float *r = RCH[k->id][p] = al(m * sizeof(float)); for (int h = 0; h < m; h++) r[h] = RCH[x->id][p][h] * st[a * m + h]; reach(k); } }
/* leaf-model features of player p's hands: mean and mean square over the run-outs of the hand's equity on the final board against the other player's root range */
static void feats(int p, float *f1, float *f2) { float ct[MH] = {0}; int o = 1 - p; memset(f1, 0, n[p] * 4); memset(f2, 0, n[p] * 4);
  for (int k = 0; k < nrc; k++) { Node y; memset(&y, 0, sizeof y); y.t = 's'; y.rc = k; y.pc = 1; float s1 = S0[p], v[MH], ro[MH]; RC *R = &rcs[k]; memset(ro, 0, sizeof ro);
    for (int j = 0; j < R->m[o]; j++) { int h = R->h[o][j]; ro[h] = w0[o][h]; } S0[p] = 0; terminal(&y, p, ro, v); S0[p] = s1;
    float cm[MH]; compat(p, ro, cm); for (int j = 0; j < R->m[p]; j++) { int h = R->h[p][j]; if (cm[h] <= 0) continue; float q = v[h] / cm[h]; f1[h] += q; f2[h] += q * q; ct[h]++; } }
  for (int h = 0; h < n[p]; h++) if (ct[h] > 0) { f1[h] /= ct[h]; f2[h] /= ct[h]; } }
int main(int argc, char **argv) {
  const char *dump = 0, *emit = 0; int nemit = 3; unsigned rs = 12345;
  for (int i = 1; i < argc; i++) { char *e = strchr(argv[i], '='); if (!e) continue; *e++ = 0; if (!strcmp(argv[i], "it")) IT = atoi(e); else if (!strcmp(argv[i], "lockit")) LIT = atoi(e); else if (!strcmp(argv[i], "rivers")) NR = atoi(e); else if (!strcmp(argv[i], "evh")) EVH = atoi(e); else if (!strcmp(argv[i], "dump")) dump = e; else if (!strcmp(argv[i], "tb")) NTB = sscanf(e, "%f,%f,%f", TB, TB + 1, TB + 2); else if (!strcmp(argv[i], "rb")) NRB = sscanf(e, "%f,%f,%f", RB, RB + 1, RB + 2); else if (!strcmp(argv[i], "eps")) EPS = atof(e); else if (!strcmp(argv[i], "emit")) emit = e; else if (!strcmp(argv[i], "nemit")) nemit = atoi(e); else if (!strcmp(argv[i], "jam")) JAM = atof(e); }
  for (int m = 0; m < 8192; m++) { SH[m] = -1; for (int hi = 12; hi >= 4; hi--) if ((m >> (hi - 4) & 31) == 31) { SH[m] = hi; break; } if (SH[m] < 0 && (m & 4111) == 4111) SH[m] = 3; }
  poolCap = (size_t)2600 << 20; pool = malloc(poolCap); rcs = malloc(3000 * sizeof(RC));
  FILE *D = dump ? fopen(dump, "ab") : 0; char id[256];
  while (scanf(" SPOT %255s", id) == 1) {
    clock_t T0 = clock(); poolUsed = 0; nrc = 0; nnodes = nact = memf = 0; nid = 0; sp = 0;
    scanf(" B %d", &nb); for (int i = 0; i < nb; i++) scanf("%d", &board[i]); scanf(" P %f %f %f %f", &potRoot, &S0[0], &S0[1], &BB);
    for (int p = 0; p < 2; p++) { scanf(" H %d", &n[p]); for (int h = 0; h < n[p]; h++) scanf("%d %d %d %f", &cmb[p][h], &c1[p][h], &c2[p][h], &w0[p][h]); }
    for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) { same[p][h] = -1; for (int g = 0; g < n[1 - p]; g++) if (cmb[p][h] == cmb[1 - p][g]) same[p][h] = g; }
    int dead[52] = {0}; for (int i = 0; i < nb; i++) dead[board[i]] = 1;
    int b5[5]; for (int i = 0; i < nb; i++) b5[i] = board[i];
    if (nb == 5) newRC(b5);
    else for (int t = 0; t < 52; t++) { if (nb == 3 ? dead[t] : t != board[3]) continue; int deck[52], m = 0; for (int r = 0; r < 52; r++) if (!dead[r] && r != t) deck[m++] = r;
      int k = nb == 4 || NR >= m ? m : NR; double step = (double)m / k, off = nb == 4 || k == m ? 0 : fmod(t * 0.618034 * step, step); nRiv[t] = k; b5[3] = t; for (int j = 0; j < k; j++) { int r = deck[(int)(off + j * step)]; rivSel[t][j] = r; b5[4] = r; rcOf[t][r] = newRC(b5); } }
    buildEq();
    if (nb == 4 && id[0] == '@') { /* emitted turn spot: Elite's own turn menu (0.5 / 1.0 pot, all-in up to 12 pots, raise 3x), OOP first */
      float z[2] = {0, 0}, tb[2] = {TB[0], TB[1]}, J = JAM; int nt = NTB, mr = MAXR; TB[0] = 0.5f; TB[1] = 1; NTB = 2; JAM = 12; MAXR = 3; autoSt = 2;
      root = street(2, -1, -1, 0, z, S0, potRoot, 0, 0, 0); autoSt = 0; TB[0] = tb[0]; TB[1] = tb[1]; NTB = nt; JAM = J; MAXR = mr; }
    else root = readTree();
    alloc(root);
    run(IT, 0); double M = mass(), br0 = value(0, 1), br1 = value(1, 1), P0 = potRoot, ex = (br0 + br1 - P0) / 2 / P0;
    double guar[2] = {P0 - br1, P0 - br0}, evs = value(0, 2);
    printf("S {\"id\":\"%s\",\"pot\":%.2f,\"n\":[%d,%d],\"nodes\":%ld,\"mb\":%ld,\"expl\":%.3f,\"ev0\":%.4f,\"secs\":%.1f}\n", id, P0 / BB, n[0], n[1], nnodes, memf >> 20, 100 * ex, evs / P0, (double)(clock() - T0) / CLOCKS_PER_SEC); fflush(stdout);
    if (EVH) for (int p = 0; p < 2; p++) { /* evh=1: every hand's share of the pot at the root (average strategies) and its check-down equity */
      float v[MH], cm[MH], e[MH]; walk(root, p, w0[p], w0[1 - p], v, 2); compat(p, w0[1 - p], cm); Node y; memset(&y, 0, sizeof y); y.t = 'e'; y.pc = potRoot; y.s[0] = S0[0]; y.s[1] = S0[1]; terminal(&y, p, w0[1 - p], e);
      printf("V %s %d", id, p); for (int h = 0; h < n[p]; h++) if (cm[h] > 0) printf(" %d:%.4f:%.4f:%.5g", cmb[p][h], v[h] / cm[h] / P0, e[h] / cm[h] / P0, w0[p][h] * cm[h]); printf("\n"); }
    for (int p = 0; p < 2; p++) RCH[0][p] = w0[p]; reach(root);
    if (D) { /* training data for leaf models: every street-end node with chips behind: reaches, average-strategy values, check-down equities */
      int hd[8] = {0x4c454146, nb, n[0], n[1], 0}; int cnt = 0; for (int q = 0; q < nid; q++) if (byid[q]->t == 'c' && RCH[q][0]) cnt++; hd[4] = cnt; fwrite(hd, 4, 8, D); fwrite(board, 4, 5, D); for (int p = 0; p < 2; p++) { fwrite(cmb[p], 4, n[p], D); fwrite(w0[p], 4, n[p], D); float f1[MH], f2[MH]; feats(p, f1, f2); fwrite(f1, 4, n[p], D); fwrite(f2, 4, n[p], D); }
      for (int q = 0; q < nid; q++) { Node *x = byid[q]; if (x->t != 'c' || !RCH[q][0]) continue; float T = x->pc + x->b[0] + x->b[1], hd2[3] = {T / BB, fminf(x->s[0], x->s[1]) / BB, 0}; fwrite(hd2, 4, 3, D);
        for (int i = 0; i < 2; i++) { float v[MH], cm[MH], e[MH]; walk(x, i, 0, RCH[q][1 - i], v, 2); compat(i, RCH[q][1 - i], cm); Node y = *x; y.t = 'e'; y.ctx = 0; y.k = 0; terminal(&y, i, RCH[q][1 - i], e); float base = x->s[i] - S0[i];
          for (int h = 0; h < n[i]; h++) { v[h] = cm[h] > 0 ? (v[h] / cm[h] - base) / T : 0; e[h] = cm[h] > 0 ? (e[h] / cm[h] - base) / T : 0; } fwrite(RCH[q][i], 4, n[i], D); fwrite(v, 4, n[i], D); fwrite(e, 4, n[i], D); } }
      fflush(D); }
    if (emit) { /* turn spots for a turn-leaf model: random (street end, turn card) states of this solution with both ranges as they arrive */
      FILE *E = fopen(emit, "a"); int cl[4096], nc = 0; double cw[4096], tw = 0; for (int q = 0; q < nid; q++) if (byid[q]->t == 'c' && RCH[q][0]) { double a = 0, b = 0; for (int h = 0; h < n[0]; h++) a += RCH[q][0][h]; for (int h = 0; h < n[1]; h++) b += RCH[q][1][h]; cl[nc] = q; cw[nc] = pow(a * b + 1e-12, 0.3); tw += cw[nc++]; }
      for (int k = 0; k < nemit && nc; k++) { rs = rs * 1103515245u + 12345u; double u = (rs >> 8 & 0xffff) / 65536.0 * tw; int j = 0; while (j < nc - 1 && u > cw[j]) u -= cw[j++]; Node *x = byid[cl[j]]; rs = rs * 1103515245u + 12345u; int cd = x->cards[(rs >> 8) % x->na];
        fprintf(E, "SPOT @%s_%d_%d B 4 %d %d %d %d P %g %g %g %g\n", id, cl[j], cd, board[0], board[1], board[2], cd, x->pc + x->b[0] + x->b[1], x->s[0], x->s[1], BB);
        for (int p = 0; p < 2; p++) { float *r = RCH[cl[j]][p], mx = 0; int m = 0; for (int h = 0; h < n[p]; h++) if (c1[p][h] != cd && c2[p][h] != cd) { if (r[h] > mx) mx = r[h]; m++; } fprintf(E, "H %d", m); for (int h = 0; h < n[p]; h++) if (c1[p][h] != cd && c2[p][h] != cd) fprintf(E, " %d %d %d %.5g", cmb[p][h], c1[p][h], c2[p][h], r[h] / mx + 1e-5); fprintf(E, "\n"); }
        fprintf(E, "END\n"); }
      fclose(E); }
    /* candidates */
    static struct { char cn[64]; int cp, nl, ids[64]; float *fx[64]; } CD[24]; int nc = 0; char cn[64]; int nl, cp; /* all candidates are scored against the free solution first, then locked one by one */ 
    while (scanf(" C %63s %d %d", cn, &cp, &nl) == 3) {
      if (nc >= 24) exit(5); int *ids = CD[nc].ids; float **fx = CD[nc].fx; strcpy(CD[nc].cn, cn); CD[nc].cp = cp; CD[nc].nl = nl; nc++;
      for (int q = 0; q < nl; q++) { char lab[64]; scanf(" L %d %63s", &ids[q], lab); Node *x = byid[ids[q]]; int m = n[cp], A = x->na; fx[q] = al(m * A * sizeof(float)); for (int h = 0; h < m; h++) for (int a = 0; a < A; a++) scanf("%f", &fx[q][a * m + h]);
        float *rO = RCH[ids[q]][1 - cp], *rI = RCH[ids[q]][cp], *v = al(m * A * sizeof(float)), cm[MH], *rs = al(m * A * sizeof(float)); strat(x, x->sum, rs); compat(cp, rO, cm);
        for (int a = 0; a < A; a++) walk(x->k[a], cp, 0, rO, v + a * m, 1);
        double L = 0, LR = 0, W = 0, fr[MAXA] = {0}, fc[MAXA] = {0}; for (int h = 0; h < m; h++) { double be = -1e30, s = 0, s2 = 0; for (int a = 0; a < A; a++) { double z = v[a * m + h]; if (z > be) be = z; s += fx[q][a * m + h] * z; s2 += rs[a * m + h] * z; } L += rI[h] * (be - s); LR += rI[h] * (be - s2); double w = rI[h] * cm[h]; W += w; for (int a = 0; a < A; a++) { fr[a] += w * rs[a * m + h]; fc[a] += w * fx[q][a * m + h]; } }
        printf("N {\"id\":\"%s\",\"cand\":\"%s\",\"p\":%d,\"node\":\"%s\",\"reach\":%.4f,\"evLoss\":%.4f,\"refLoss\":%.4f,\"potBB\":%.2f,\"acts\":[", id, cn, cp, lab, W / M, 100 * L / W / P0, 100 * LR / W / P0, (x->pc + x->b[0] + x->b[1]) / BB);
        for (int a = 0; a < A; a++) printf("%s%.2f", a ? "," : "", x->act[a] / BB); printf("],\"ref\":["); for (int a = 0; a < A; a++) printf("%s%.3f", a ? "," : "", fr[a] / W); printf("],\"cnd\":["); for (int a = 0; a < A; a++) printf("%s%.3f", a ? "," : "", fc[a] / W); printf("]}\n"); }
    }
    for (int k = 0; k < nc; k++) { int *ids = CD[k].ids; float **fx = CD[k].fx; char *cn = CD[k].cn; int cp = CD[k].cp, nl = CD[k].nl;
      if (LIT > 0) { /* lock, re-solve warm, guaranteed value */
        for (int q = 0; q < nl; q++) byid[ids[q]]->fix = fx[q];
        size_t pu = poolUsed; run(LIT, 10); double g = P0 - value(1 - cp, 1);
        for (int q = 0; q < nl; q++) byid[ids[q]]->fix = 0; poolUsed = pu;
        printf("G {\"id\":\"%s\",\"cand\":\"%s\",\"p\":%d,\"gLoss\":%.4f,\"potBB\":%.2f}\n", id, cn, cp, 100 * (guar[cp] - g) / P0, P0 / BB);
      }
      fflush(stdout);
    }
    scanf(" END"); printf("T %s %.1f\n", id, (double)(clock() - T0) / CLOCKS_PER_SEC); fflush(stdout);
  }
  return 0;
}
