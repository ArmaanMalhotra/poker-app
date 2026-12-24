/* Fit the pairwise 'fit' leaf (js/ai/solver.js leaf 'fit') to refsolve.c dumps. cc -O3 -o fitleaf fitleaf.c ; fitleaf out.json ridge train.bin... -- test.bin...
   Model: (value - check-down equity) of a hand, in pots, = sum_ab TH[spr][a][b] phi_a(OOP) phi_b(IP), averaged over the opponent's reach; minus that for IP (zero-sum). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#define NX 8
#define NF (2 * NX)
#define NS 6
static const float XK[NX] = {0.02f, 0.18f, 0.34f, 0.5f, 0.65f, 0.78f, 0.9f, 0.98f}; static const float SK[NS] = {0.25f, 0.6f, 1.2f, 2.2f, 3.8f, 7.0f};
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

/* range-free features, as solver.js fitFeats: mean and mean square, over every run-out, of the combo's percentile among all combos */
static int CA[1326], CB[1326], cbd[5] = {-1}; static float g1[1326], g2[1326]; static int cl(const void *a, const void *b) { long x = *(const long *)a, y = *(const long *)b; return x < y ? -1 : x > y; }
static void feats(const int *bd, int nb) {
  if (!memcmp(cbd, bd, nb * 4)) return; memcpy(cbd, bd, nb * 4); static double m[1326], m2[1326], ct[1326]; memset(m, 0, sizeof m); memset(m2, 0, sizeof m2); memset(ct, 0, sizeof ct);
  int dead[52] = {0}, c[7]; for (int i = 0; i < nb; i++) { dead[bd[i]] = 1; c[i] = bd[i]; }
  for (int t = 0; t < (nb == 3 ? 52 : 1); t++) { if (nb == 3) { if (dead[t]) continue; dead[t] = 1; c[3] = t; } for (int v = nb == 3 ? t + 1 : 0; v < 52; v++) { if (dead[v]) continue; if (nb == 3 && (t * 31 + v * 17) % 3) continue; dead[v] = 1; c[4] = v; static long k[1326]; int n = 0;
      for (int q = 0; q < 1326; q++) if (!dead[CA[q]] && !dead[CB[q]]) { c[5] = CA[q]; c[6] = CB[q]; k[n++] = (long)ev7(c) * 2048 + q; } qsort(k, n, sizeof(long), cl);
      for (int g = 0; g < n;) { long r = k[g] / 2048; int e = g + 1; while (e < n && k[e] / 2048 == r) e++; double p = (g + e) / 2.0 / n; for (int q = g; q < e; q++) { int z = k[q] % 2048; m[z] += p; m2[z] += p * p; ct[z]++; } g = e; } dead[v] = 0; } if (nb == 3) dead[t] = 0; }
  for (int q = 0; q < 1326; q++) { g1[q] = ct[q] ? m[q] / ct[q] : 0; g2[q] = ct[q] ? m2[q] / ct[q] : 0; }
}
#define P (NS * NF * NF)
static double *ATA, *ATb, th[P]; static int hats(float x, const float *K, int n, int *i, float *w) { if (x <= K[0]) { i[0] = 0; w[0] = 1; return 1; } if (x >= K[n - 1]) { i[0] = n - 1; w[0] = 1; return 1; } int j = 0; while (x > K[j + 1]) j++; float u = (x - K[j]) / (K[j + 1] - K[j]); i[0] = j; w[0] = 1 - u; i[1] = j + 1; w[1] = u; return 2; }
static int phi(float m, float m2, int *id, float *w) { int i[2]; float u[2]; int k = hats(m, XK, NX, i, u), c = 0; float v = m2 - m * m; float sd = sqrtf(v > 0 ? v : 0) * 4 - 0.6f; for (int j = 0; j < k; j++) { id[c] = i[j]; w[c++] = u[j]; id[c] = NX + i[j]; w[c++] = u[j] * sd; } return c; }
static double sse[NS + 1][2], sst[NS + 1], sw[NS + 1];
static void pass(const char *fn, int test) {
  FILE *f = fopen(fn, "rb"); if (!f) { fprintf(stderr, "no %s\n", fn); return; } int hd[8];
  while (fread(hd, 4, 8, f) == 8 && hd[0] == 0x4c454146) {
    int n[2] = {hd[2], hd[3]}, bd[5]; fread(bd, 4, 5, f); static float w[2][500], f1[2][500], f2[2][500], r[2][500], v[2][500], e[2][500]; static int cb[2][500];
    for (int p = 0; p < 2; p++) { fread(cb[p], 4, n[p], f); fread(w[p], 4, n[p], f); fread(f1[p], 4, n[p], f); fread(f2[p], 4, n[p], f); }
    feats(bd, hd[1]); for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) { f1[p][h] = g1[cb[p][h]]; f2[p][h] = g2[cb[p][h]]; }
    double W0[2] = {0}; for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) W0[p] += w[p][h];
    for (int l = 0; l < hd[4]; l++) {
      float h2[3]; if (fread(h2, 4, 3, f) != 3) { fclose(f); return; } int sh = 0; for (int p = 0; p < 2; p++) sh |= fread(r[p], 4, n[p], f) != n[p] || fread(v[p], 4, n[p], f) != n[p] || fread(e[p], 4, n[p], f) != n[p]; if (sh) { fclose(f); return; } /* a file still being written */
      float spr = h2[1] / h2[0], ls[NS]; for (int k = 0; k < NS; k++) ls[k] = logf(SK[k]); int si[2]; float su[2]; int ns = hats(logf(spr), ls, NS, si, su); double R[2] = {0}, F[2][NF] = {{0}};
      for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) { R[p] += r[p][h]; int id[4]; float u[4]; int c = phi(f1[p][h], f2[p][h], id, u); for (int q = 0; q < c; q++) F[p][id[q]] += r[p][h] * u[q]; }
      if (R[0] < 1e-6 || R[1] < 1e-6) continue; for (int p = 0; p < 2; p++) for (int a = 0; a < NF; a++) F[p][a] /= R[p];
      double lw = sqrt(R[0] / W0[0] * R[1] / W0[1]) * h2[0] / 5; if (lw < 1e-4) continue; /* leaf weight ~ sqrt(reach) x pot */
      int sb = si[ns == 2 && su[1] > su[0] ? 1 : 0];
      for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) { double wt = lw * (r[p][h] + 0.02 * w[p][h] * R[p] / W0[p]) / R[p]; if (wt <= 1e-9) continue; double y = v[p][h] - e[p][h], sg = p ? -1 : 1; int id[4]; float u[4]; int c = phi(f1[p][h], f2[p][h], id, u), k = 0; static int ix[256]; static double xv[256];
        for (int s = 0; s < ns; s++) for (int q = 0; q < c; q++) for (int b = 0; b < NF; b++) { double z = sg * su[s] * u[q] * F[1 - p][b]; if (z == 0) continue; ix[k] = si[s] * NF * NF + (p ? b * NF + id[q] : id[q] * NF + b); xv[k++] = z; }
        if (!test) { for (int a = 0; a < k; a++) { double z = wt * xv[a]; ATb[ix[a]] += z * y; double *row = ATA + (size_t)ix[a] * P; for (int b = 0; b < k; b++) row[ix[b]] += z * xv[b]; } }
        else { double pr = 0; for (int a = 0; a < k; a++) pr += th[ix[a]] * xv[a]; for (int g = 0; g < 2; g++) { int j = g ? NS : sb; sw[j] += wt; sst[j] += wt * y * y; sse[j][0] += wt * (y - pr) * (y - pr); } } }
    }
  }
  fclose(f);
}
int main(int argc, char **argv) {
  for (int m = 0; m < 8192; m++) { SH[m] = -1; for (int hi = 12; hi >= 4; hi--) if ((m >> (hi - 4) & 31) == 31) { SH[m] = hi; break; } if (SH[m] < 0 && (m & 4111) == 4111) SH[m] = 3; } { int k = 0; for (int a = 0; a < 52; a++) for (int b = a + 1; b < 52; b++) { CA[k] = a; CB[k++] = b; } }
  ATA = calloc((size_t)P * P, 8); ATb = calloc(P, 8); double ridge = atof(argv[2]); int i = 3; for (; i < argc && strcmp(argv[i], "--"); i++) pass(argv[i], 0);
  /* smoothness: neighbouring knots and neighbouring SPRs alike, plus a small ridge */
  double tr = 0; for (int a = 0; a < P; a++) tr += ATA[(size_t)a * P + a]; tr /= P;
  #define PAIR(a, b, k) { double q = (k) * ridge * tr; ATA[(size_t)(a) * P + (a)] += q; ATA[(size_t)(b) * P + (b)] += q; ATA[(size_t)(a) * P + (b)] -= q; ATA[(size_t)(b) * P + (a)] -= q; }
  for (int s = 0; s < NS; s++) for (int a = 0; a < NF; a++) for (int b = 0; b < NF; b++) { int k = s * NF * NF + a * NF + b; ATA[(size_t)k * P + k] += 0.05 * ridge * tr; if (s + 1 < NS) PAIR(k, k + NF * NF, 0.5); if (a % NX < NX - 1) PAIR(k, k + NF, 1); if (b % NX < NX - 1) PAIR(k, k + 1, 1); }
  for (int j = 0; j < P; j++) { double *rj = ATA + (size_t)j * P; for (int k = 0; k < j; k++) { double *rk = ATA + (size_t)k * P, z = rj[k]; for (int q = 0; q < k; q++) z -= rj[q] * rk[q]; rj[k] = z / rk[k]; } double d = rj[j]; for (int q = 0; q < j; q++) d -= rj[q] * rj[q]; rj[j] = sqrt(d); }
  for (int j = 0; j < P; j++) { double z = ATb[j]; for (int k = 0; k < j; k++) z -= ATA[(size_t)j * P + k] * th[k]; th[j] = z / ATA[(size_t)j * P + j]; }
  for (int j = P - 1; j >= 0; j--) { double z = th[j]; for (int k = j + 1; k < P; k++) z -= ATA[(size_t)k * P + j] * th[k]; th[j] = z / ATA[(size_t)j * P + j]; }
  for (i++; i < argc; i++) pass(argv[i], 1);
  for (int s = 0; s <= NS; s++) if (sw[s] > 0) fprintf(stderr, "spr %s%.2f  rms correction %.4f pot, rms error left %.4f, R2 %.3f\n", s == NS ? "all " : "", s == NS ? 0 : SK[s], sqrt(sst[s] / sw[s]), sqrt(sse[s][0] / sw[s]), 1 - sse[s][0] / sst[s]);
  FILE *o = fopen(argv[1], "w"); fprintf(o, "{\"xk\":["); for (int a = 0; a < NX; a++) fprintf(o, "%s%g", a ? "," : "", XK[a]); fprintf(o, "],\"sk\":["); for (int a = 0; a < NS; a++) fprintf(o, "%s%g", a ? "," : "", SK[a]); fprintf(o, "],\"th\":["); for (int a = 0; a < P; a++) fprintf(o, "%s%d", a ? "," : "", (int)lrint(th[a] * 1000)); fprintf(o, "]}\n"); fclose(o); return 0;
}
