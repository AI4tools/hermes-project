// P4.1: home-prefix folding in C (the last normalisation step).
//
// Python still owns path *resolution* (HOME/HERMES_HOME, realpath, MSYS drive and
// variable spellings): it hands this function the final spelling list, so no
// getenv/realpath logic is duplicated here. C only does the text folding, matching
// approval_home_fold._fold_home_prefixes:
//   * a spelling matches with either separator between components, case-insensitively;
//   * an optional escape before a space is tolerated ("John\ Smith" == "John Smith");
//   * a non-empty tail is mandatory, so a bare home never folds;
//   * a single-component home needs a leading separator and a path-start context;
//   * the tail's backslashes become '/'.
#include "normalize.h"

#include <stdlib.h>
#include <string.h>

typedef struct {
  uint32_t *buf;
  int len, cap;
} Buf;

static void push(Buf *b, uint32_t c) {
  if (b->len + 1 >= b->cap) {
    b->cap = b->cap ? b->cap * 2 : 64;
    b->buf = (uint32_t *)realloc(b->buf, sizeof(uint32_t) * (size_t)b->cap);
  }
  b->buf[b->len++] = c;
}

static int cp_is_space_p(uint32_t c) {
  if (c == ' ' || (c >= 0x09 && c <= 0x0D)) return 1;
  if (c == 0x85 || c == 0xA0 || c == 0x1680) return 1;
  if (c >= 0x2000 && c <= 0x200A) return 1;
  if (c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000) return 1;
  return 0;
}

static int is_sep(uint32_t c) { return c == '/' || c == '\\'; }

static int tail_stop(uint32_t c) {
  return cp_is_space_p(c) || c == '\'' || c == '"' || c == '`' || c == ';' || c == '|' ||
         c == '&' || c == '<' || c == '>' || c == '(' || c == ')';
}

static uint32_t lower(uint32_t c) {
  if (c >= 'A' && c <= 'Z') return c - 'A' + 'a';
  return c;
}

// Splits *s* into components (separator runs are dropped). Returns the count.
static int split_components(const uint32_t *s, int n, int *bounds, int max_parts) {
  int count = 0, i = 0;
  while (i < n) {
    while (i < n && is_sep(s[i])) ++i;
    if (i >= n) break;
    int start = i;
    while (i < n && !is_sep(s[i])) ++i;
    if (count < max_parts) {
      bounds[count * 2] = start;
      bounds[count * 2 + 1] = i;
    }
    ++count;
  }
  return count;
}

// Tries to match the spelling's components at *pos*; on success sets *tail_start*
// (the first character of the mandatory separator run) and returns the match end.
static int match_at(const uint32_t *cp, int n, const uint32_t *sp, const int *bounds, int parts,
                    int pos, int single, int *tail_start) {
  int i = pos;
  if (single) {
    // Mandatory leading separator run, and a path-start context before it.
    if (i == 0 || !is_sep(cp[i])) return -1;
    uint32_t before = cp[i - 1];
    if (before == '_' || (before >= '0' && before <= '9') || (before >= 'a' && before <= 'z') ||
        (before >= 'A' && before <= 'Z') || before == '.' || before == '~' || before == '$' ||
        before == '}' || before == '/' || before == '\\' || before == '-')
      return -1;
  } else {
    while (i < n && is_sep(cp[i])) ++i;
  }

  for (int k = 0; k < parts; ++k) {
    int a = bounds[k * 2], b = bounds[k * 2 + 1];
    if (k > 0) {
      if (i >= n || !is_sep(cp[i])) return -1;
      while (i < n && is_sep(cp[i])) ++i;
    }
    for (int t = a; t < b; ++t) {
      if (i >= n) return -1;
      // Tolerate an optional escape before a space ("John\ Smith").
      if (sp[t] == ' ' && cp[i] == '\\' && i + 1 < n && cp[i + 1] == ' ') ++i;
      if (lower(cp[i]) != lower(sp[t])) return -1;
      ++i;
    }
  }

  // A non-empty tail is mandatory: at least one separator plus a non-stopping char.
  if (i >= n || !is_sep(cp[i])) return -1;
  int sep_start = i;
  while (i < n && is_sep(cp[i])) ++i;
  if (i >= n || tail_stop(cp[i])) return -1;
  *tail_start = sep_start;
  return i;
}

uint32_t *hx_fold_home(const uint32_t *cp, int n, const uint32_t *const *spellings,
                       const int *spelling_lens, int spelling_count, const uint32_t *replacement,
                       int replacement_len, int *out_len) {
  // Longest component count first, so a deeper home folds before an overlapping one.
  int order[64];
  int parts_of[64];
  int count = spelling_count < 64 ? spelling_count : 64;
  int bounds[64][64];
  for (int k = 0; k < count; ++k) {
    int parts = split_components(spellings[k], spelling_lens[k], bounds[k], 32);
    parts_of[k] = parts;
    order[k] = k;
  }
  for (int a = 0; a < count; ++a)
    for (int b = a + 1; b < count; ++b)
      if (parts_of[order[b]] > parts_of[order[a]]) {
        int tmp = order[a];
        order[a] = order[b];
        order[b] = tmp;
      }

  Buf out = {0};
  int i = 0;
  while (i < n) {
    int matched = 0;
    for (int oi = 0; oi < count && !matched; ++oi) {
      int k = order[oi];
      if (parts_of[k] == 0) continue;
      int tail_start = 0;
      int end = match_at(cp, n, spellings[k], bounds[k], parts_of[k], i, parts_of[k] == 1, &tail_start);
      if (end < 0) continue;
      for (int t = 0; t < replacement_len; ++t) push(&out, replacement[t]);
      for (int t = tail_start; t < end; ++t) push(&out, cp[t] == '\\' ? '/' : cp[t]);
      i = end;
      matched = 1;
    }
    if (!matched) {
      push(&out, cp[i]);
      ++i;
    }
  }
  *out_len = out.len;
  return out.buf;
}
