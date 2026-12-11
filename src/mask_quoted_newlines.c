// P4: _mask_quoted_newlines — raw newlines inside single/double quotes become a
// space so the flat command-position class does not treat quoted data as commands.
//
// A $(...) / backtick substitution inside double quotes is EXECUTABLE: its body is
// re-scanned with a fresh quote state, so a newline there is NOT masked.
#include "normalize.h"

#include <stdlib.h>

#include "shell_scan.h"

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

static void mask_span(const uint32_t *cp, int n, int start, int end, Buf *out);

static void mask_span(const uint32_t *cp, int n, int start, int end, Buf *out) {
  if (start >= end) return;

  hx_scan_flags f;
  f.start = start;
  f.end = end;
  f.subst_u = 0;
  f.subst_q = 1;  // substitutions recognised inside double quotes only
  f.brace = 0;
  f.comments = 1;
  f.stop_unterminated = 0;
  f.naive_backtick = 0;

  int cap = (end - start) * 2 + 16;
  hx_step *steps = (hx_step *)malloc(sizeof(hx_step) * (size_t)cap);
  int needed = 0, exceeded = 0, remaining = 0;
  int got = hx_scan_cp(cp, n, &f, -1, steps, cap, &needed, &exceeded, &remaining);
  if (got < 0) {
    free(steps);
    steps = (hx_step *)malloc(sizeof(hx_step) * (size_t)(needed + 8));
    if (!steps) return;
    got = hx_scan_cp(cp, n, &f, -1, steps, needed + 8, &needed, &exceeded, &remaining);
    if (got < 0) {
      free(steps);
      return;
    }
  }

  for (int k = 0; k < got; ++k) {
    int kind = steps[k].kind, i = steps[k].i, j = steps[k].j, quote = steps[k].quote;
    if (kind == HX_SUBST && j > i) {
      // Executable body inside double quotes: keep it raw; recurse so an inner
      // quoted newline is still masked.
      push(out, cp[i]);
      if (cp[i] == '`') {
        mask_span(cp, n, i + 1, j - 1, out);
        push(out, cp[j - 1]);
      } else {
        push(out, cp[i + 1]);
        mask_span(cp, n, i + 2, j - 1, out);
        push(out, cp[j - 1]);
      }
      continue;
    }
    if (quote != 0 && (cp[i] == '\n' || cp[i] == '\r')) {
      push(out, ' ');
      continue;
    }
    for (int t = i; t < j; ++t) push(out, cp[t]);
  }
  free(steps);
}

uint32_t *hx_mask_quoted_newlines(const uint32_t *cp, int n, int *out_len) {
  Buf out = {0};
  mask_span(cp, n, 0, n, &out);
  *out_len = out.len;
  if (!out.buf) {
    out.buf = (uint32_t *)malloc(sizeof(uint32_t));
    out.buf[0] = 0;
  }
  return out.buf;
}
