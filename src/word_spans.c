// Native port of the *scanning* half of approval_detection:
//   _iter_shell_command_starts  -> hx_command_starts
//   _read_shell_word            -> hx_read_word
//
// Decisions stay in Python (wrapper tables, transitions, deobfuscation); this only
// produces code-point offsets, so one call replaces dozens of _scan_shell calls.
#include "shell_scan.h"
#include "word_spans.h"

#include <stdlib.h>

typedef struct {
  const uint32_t *cp;
  int n;
  int *out;
  int cap;
  int count;
  int overflow;
  int budget;
  int exceeded;
} Starts;

static void push_start(Starts *s, int value) {
  if (s->budget >= 0) {
    s->budget -= 1;
    if (s->budget < 0) {
      s->exceeded = 1;
      return;
    }
  }
  if (s->count >= s->cap) {
    s->overflow = 1;
  } else {
    s->out[s->count] = value;
  }
  s->count += 1;
}

static int cp_isspace_w(uint32_t c) {
  if (c == ' ' || (c >= 0x09 && c <= 0x0D)) return 1;
  if (c == 0x85 || c == 0xA0 || c == 0x1680) return 1;
  if (c >= 0x2000 && c <= 0x200A) return 1;
  if (c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000) return 1;
  return 0;
}

static int is_comment_start_w(const uint32_t *cp, int len, int index) {
  if (index < 0 || index >= len || cp[index] != '#') return 0;
  if (index == 0) return 1;
  uint32_t prev = cp[index - 1];
  if (!(cp_isspace_w(prev) || prev == ';' || prev == '&' || prev == '|' || prev == '(' ||
        prev == ')' || prev == '<' || prev == '>'))
    return 0;
  int j = index - 2;
  while (j >= 0 && cp[j] == '\\') --j;
  return ((index - 2 - j) % 2) == 0;
}

// One _scan_shell pass with subst="uq", brace=0, stop_unterminated, comments.
static int scan_pass(const uint32_t *cp, int n, int start, int end, int budget,
                     hx_step *steps, int cap, int *needed, int *exceeded, int *remaining) {
  hx_scan_flags f;
  f.start = start;
  f.end = end;
  f.subst_u = 1;
  f.subst_q = 1;
  f.brace = 0;
  f.comments = 1;
  f.stop_unterminated = 1;
  f.naive_backtick = 0;
  return hx_scan_cp(cp, n, &f, budget, steps, cap, needed, exceeded, remaining);
}

static void walk(Starts *s, int start, int end, hx_step *buf, int cap);

static void walk(Starts *s, int start, int end, hx_step *buf, int cap) {
  if (s->exceeded) return;
  int budget = s->budget;
  int needed = 0, exceeded = 0, remaining = 0;
  int got = scan_pass(s->cp, s->n, start, end, budget, buf, cap, &needed, &exceeded, &remaining);
  if (got < 0) return;  // caller sized the buffer from a dry run
  s->budget = remaining;
  if (exceeded) s->exceeded = 1;

  int skip = -1;
  for (int k = 0; k < got; ++k) {
    int kind = buf[k].kind, i = buf[k].i, j = buf[k].j, quote = buf[k].quote;
    if (kind == HX_SUBST) {
      int inner = i + ((s->cp[i] == '`') ? 1 : 2);
      push_start(s, inner);
      walk(s, inner, (j < 0) ? end : j - 1, buf, cap);
    } else if (kind == HX_CHAR && quote == 0 && i != skip) {
      uint32_t c = s->cp[i];
      if (c == '(' || c == ';' || c == '\n' ||
          (c == '{' && (i == 0 || cp_isspace_w(s->cp[i - 1]) || s->cp[i - 1] == '(' ||
                        s->cp[i - 1] == ';' || s->cp[i - 1] == '&' || s->cp[i - 1] == '|' ||
                        s->cp[i - 1] == ')'))) {
        push_start(s, i + 1);
      } else if (c == '&' || c == '|') {
        int repeated = (i + 1 < end && s->cp[i + 1] == c);
        if (repeated) skip = i + 1;
        push_start(s, i + 1 + (repeated ? 1 : 0));
      }
    }
    if (s->exceeded) return;
  }
}

int hx_command_starts(const uint32_t *cp, int n, int budget, int *out, int cap,
                      int *needed, int *exceeded, int *remaining) {
  // Dry run sizes the step buffer for the whole command; steps never exceed n*2+16.
  int stepcap = n * 2 + 16;
  hx_step *buf = (hx_step *)malloc(sizeof(hx_step) * (size_t)stepcap);
  if (!buf) return -2;

  Starts s;
  s.cp = cp;
  s.n = n;
  s.out = out;
  s.cap = cap;
  s.count = 0;
  s.overflow = 0;
  s.budget = budget;
  s.exceeded = 0;

  push_start(&s, 0);
  walk(&s, 0, n, buf, stepcap);

  free(buf);
  if (needed) *needed = s.count;
  if (exceeded) *exceeded = s.exceeded;
  if (remaining) *remaining = s.budget;
  return s.overflow ? -1 : s.count;
}

// _read_shell_word: start/end of the raw word at pos (subst="u", brace=1).
// Stepped directly rather than via hx_scan_cp: the Python generator stops at the
// first separator, so materialising the whole remaining command here would make a
// per-word call O(n) and the whole command O(n^2).
static int skip_subst(const uint32_t *cp, int n, int i) {
  // i points at '$' or '`'; returns the index after the substitution, or -1.
  if (cp[i] == '`') {
    int k = i + 1;
    while (k < n) {
      if (cp[k] == 0x5C) { k += 2; continue; }
      if (cp[k] == '`') return k + 1;
      ++k;
    }
    return -1;
  }
  if (i + 1 < n && cp[i + 1] == '(') {
    int depth = 1, k = i + 2, quote = 0;
    while (k < n) {
      uint32_t c = cp[k];
      if (quote != 0x27 && c == 0x5C) { k += 2; continue; }
      if (c == 0x27 || c == 0x22) { quote = (quote == (int)c) ? 0 : (quote ? quote : (int)c); ++k; continue; }
      if (!quote) {
        if (c == '(') ++depth;
        else if (c == ')') { --depth; if (depth == 0) return k + 1; }
      }
      ++k;
    }
    return -1;
  }
  if (i + 1 < n && cp[i + 1] == '{') {
    int k = i + 2;
    while (k < n && cp[k] != '}') ++k;
    return (k < n) ? k + 1 : -1;
  }
  return -1;
}

int hx_read_word(const uint32_t *cp, int n, int pos, int *out_start, int *out_end) {
  while (pos < n && cp_isspace_w(cp[pos])) ++pos;
  const int start = pos;
  int end = pos;
  int quote = 0;
  int i = pos;
  while (i < n) {
    uint32_t ch = cp[i];
    int kind = HX_CHAR, j = i + 1;
    if (quote != 0x27 && ch == 0x5C && i + 1 < n) {
      kind = HX_ESC;
      j = i + 2;
    } else if ((quote && ch == (uint32_t)quote) || (!quote && (ch == 0x27 || ch == 0x22))) {
      kind = HX_QUOTE;
    } else if (quote != 0x27 && ((quote == 0) || (quote == 0x22)) &&
               (ch == '`' || (ch == '$' && i + 1 < n && (cp[i + 1] == '(' ||
                (cp[i + 1] == '{' && quote == 0))))) {
      int close = skip_subst(cp, n, i);
      if (close > 0) { kind = HX_SUBST; j = close; }
    }
    if (kind == HX_CHAR && quote == 0) {
      uint32_t c = cp[i];
      if (cp_isspace_w(c) || c == ';' || c == '&' || c == '|' || c == '<' || c == '>' ||
          c == '(' || c == ')')
        break;
    }
    end = j;
    if (kind == HX_QUOTE) quote = quote ? 0 : (int)ch;
    i = j;
  }
  if (out_start) *out_start = start;
  if (out_end) *out_end = end;
  return 0;
}

int hx_skip_whitespace(const uint32_t *cp, int n, int pos) {
  while (pos < n && cp_isspace_w(cp[pos])) ++pos;
  return pos;
}
