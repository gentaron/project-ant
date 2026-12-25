// Walk every set of non-crossing diagonals of an n-gon that extends a prefix,
// and count the resulting cell shapes. Integers only, no allocation.
#include <stdint.h>
#define MAXN 20
#define MAXC 170 /* n(n-3)/2 at n = 20 */
#define W 3
#define MAXT 400 /* partitions of 18: 385 */

typedef struct {
  int m, limit;
  uint64_t ok[MAXC][W];          // later chords that do not cross chord i
  uint32_t inner[MAXC], outer[MAXC], ends[MAXC];
  const int16_t *next;           // next[type][s][p]: split a cell of size s, one part of size p
  uint64_t *count;
} Ctx;

static void walk(const Ctx *c, const uint64_t *open, const uint32_t *cells, int k, int type) {
  c->count[type]++;
  if (k > c->limit) return;
  uint32_t mine[MAXN];
  for (int i = 0; i < k; i++) mine[i] = cells[i];
  for (int w = 0; w < W; w++) {
    uint64_t left = open[w];
    while (left) {
      int i = w * 64 + __builtin_ctzll(left);
      left &= left - 1;
      int j = 0;
      while ((cells[j] & c->ends[i]) != c->ends[i]) j++;
      uint32_t whole = cells[j], a = whole & c->inner[i], b = whole & c->outer[i];
      int t = c->next[(type * (MAXN + 1) + __builtin_popcount(whole)) * (MAXN + 1) + __builtin_popcount(a)];
      uint64_t rest[W];
      uint64_t any = 0;
      for (int v = 0; v < W; v++) any |= rest[v] = open[v] & c->ok[i][v];
      if (!any || k >= c->limit) { c->count[t]++; continue; }
      mine[j] = a;
      mine[k] = b;
      walk(c, rest, mine, k + 1, t);
      mine[j] = whole;
    }
  }
}

// limit: largest number of chords in a visited set. Returns 0, or -1 for a bad prefix.
int polygon_walk(int n, const int *prefix, int len, int limit, const int16_t *next, uint64_t *count) {
  if (n < 3 || n > MAXN || len < 0 || len > limit) return -1;
  Ctx c = {.limit = limit, .next = next, .count = count};
  int A[MAXC], B[MAXC];
  for (int a = 0; a < n; a++)
    for (int b = a + 2; b < n; b++)
      if (a || b != n - 1) {
        uint32_t upto = (2u << b) - (1u << a);
        A[c.m] = a; B[c.m] = b;
        c.ends[c.m] = 1u << a | 1u << b;
        c.inner[c.m] = upto;
        c.outer[c.m] = ~upto | c.ends[c.m];
        c.m++;
      }
  for (int i = 0; i < c.m; i++)
    for (int j = i + 1; j < c.m; j++)
      if (!((A[i] < A[j] && A[j] < B[i] && B[i] < B[j]) || (A[j] < A[i] && A[i] < B[j] && B[j] < B[i])))
        c.ok[i][j / 64] |= 1ull << (j % 64);
  uint64_t open[W] = {0};
  for (int i = 0; i < c.m; i++) open[i / 64] |= 1ull << (i % 64);
  uint32_t cells[MAXN] = {(1u << n) - 1};
  int k = 1, type = 0;
  for (int q = 0; q < len; q++) {
    int i = prefix[q], j = 0;
    if (i < 0 || i >= c.m || !(open[i / 64] >> (i % 64) & 1)) return -1;
    while ((cells[j] & c.ends[i]) != c.ends[i]) j++;
    uint32_t whole = cells[j], a = whole & c.inner[i];
    type = next[(type * (MAXN + 1) + __builtin_popcount(whole)) * (MAXN + 1) + __builtin_popcount(a)];
    cells[j] = a;
    cells[k++] = whole & c.outer[i];
    for (int v = 0; v < W; v++) open[v] &= c.ok[i][v];
  }
  walk(&c, open, cells, k, type);
  return 0;
}
