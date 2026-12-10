// Code-point implementation of _scan_shell. See shell_scan.h for the contract.
#include "shell_scan.h"

typedef struct {
  const uint32_t *cp;
  int n;
  const hx_scan_flags *f;
  hx_step *out;
  int cap;
  int count;      // steps produced (may exceed cap)
  int overflow;
  int budget;     // -1 => unlimited
  int exceeded;
} Sink;

static void emit(Sink *s, int kind, int i, int j, int quote, int charge) {
  if (s->budget >= 0) {
    s->budget -= 1;
    if (s->budget < 0) {
      s->exceeded = 1;
      return;
    }
    if (charge > 0) {
      s->budget -= charge;
      if (s->budget < 0) {
        s->exceeded = 1;
        return;
      }
    }
  }
  if (s->count >= s->cap) {
    s->overflow = 1;
  } else {
    s->out[s->count].kind = kind;
    s->out[s->count].i = i;
    s->out[s->count].j = j;
    s->out[s->count].quote = quote;
    s->out[s->count].charge = charge;
  }
  s->count += 1;
}

// Python's str.isspace() over the code points that show up in commands.
static int cp_isspace(uint32_t c) {
  if (c == ' ' || (c >= 0x09 && c <= 0x0D)) return 1;
  if (c == 0x85 || c == 0xA0 || c == 0x1680) return 1;
  if (c >= 0x2000 && c <= 0x200A) return 1;
  if (c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000) return 1;
  return 0;
}

static int cp_is_sep(uint32_t c) {
  return c == ';' || c == '&' || c == '|' || c == '(' || c == ')' || c == '<' || c == '>';
}

// tools/approval_ansi_c._is_shell_comment_start
static int is_comment_start(const uint32_t *cp, int len, int index) {
  if (index < 0 || index >= len || cp[index] != '#') return 0;
  if (index == 0) return 1;
  uint32_t prev = cp[index - 1];
  if (!(cp_isspace(prev) || cp_is_sep(prev))) return 0;
  int j = index - 2;
  while (j >= 0 && cp[j] == '\\') --j;
  return ((index - 2 - j) % 2) == 0;
}

// re.compile(r"(?:\\.|[^`\\])*`").match(text, start + 1) -> index after the closing backtick
static int backtick_end(const uint32_t *cp, int len, int start) {
  int i = start + 1;
  while (i < len) {
    if (cp[i] == '\\') {
      if (i + 1 >= len) return -1;
      i += 2;
      continue;
    }
    if (cp[i] == '`') return i + 1;
    ++i;
  }
  return -1;
}

static int scan_shell(Sink *s, int start, int end);

// _dollar_paren_end: depth counting over a default-flag sub-scan
static int dollar_paren_end(Sink *s, int start) {
  const uint32_t *cp = s->cp;
  const int len = s->n;
  int depth = 1;
  int i = start + 2;
  int quote = 0;
  while (i < len) {
    uint32_t ch = cp[i];
    int kind = HX_CHAR;
    int j = i + 1;
    if (quote != '\'' && ch == '\\' && i + 1 < len) {
      kind = HX_ESC;
      j = i + 2;
    } else if ((quote && ch == (uint32_t)quote) || (!quote && (ch == '\'' || ch == '"'))) {
      kind = HX_QUOTE;
    }
    if (kind == HX_CHAR && quote == 0) {
      if (ch == '$' && i + 1 < len && cp[i + 1] == '(') ++depth;
      if (ch == ')') {
        --depth;
        if (depth == 0) return i + 1;
      }
    }
    if (kind == HX_QUOTE) quote = quote ? 0 : (int)ch;
    i = j;
  }
  return -1;
}

static int scan_shell(Sink *s, int start, int end) {
  const uint32_t *cp = s->cp;
  const int n = (end < 0) ? s->n : end;
  const hx_scan_flags *f = s->f;

  int quote = 0;
  int i = start;
  while (i < n) {
    if (s->exceeded) return 0;
    if (s->budget == 0) {
      // One unit is due before this step is lexed.
      s->budget = -2;  // mark "would go negative"
      s->exceeded = 1;
      return 0;
    }
    uint32_t ch = cp[i];
    int kind = HX_CHAR;
    int j = i + 1;
    int charge = 0;

    if (f->comments && quote == 0 && is_comment_start(cp, s->n, i)) {
      kind = HX_COMMENT;
      int k = i;
      while (k < n && cp[k] != '\n') ++k;
      j = k;
    } else if (quote != '\'' && ch == '\\' && i + 1 < n) {
      kind = HX_ESC;
      j = i + 2;
    } else if ((quote && ch == (uint32_t)quote) || (!quote && (ch == '\'' || ch == '"'))) {
      kind = HX_QUOTE;
    } else if (quote != '\'' &&
               ((quote && f->subst_q) || (!quote && f->subst_u)) &&
               (ch == '`' || (ch == '$' && i + 1 < n && cp[i + 1] == '(') ||
                (f->brace && quote == 0 && ch == '$' && i + 1 < n && cp[i + 1] == '{'))) {
      int close = -1;
      if (ch == '`') {
        if (f->naive_backtick) {
          int k = i + 1;
          while (k < n && cp[k] != '`') ++k;
          close = (k < n) ? k + 1 : -1;
        } else {
          close = backtick_end(cp, s->n, i);
          if (close >= 0) charge = close - i;
        }
      } else if (cp[i + 1] == '(') {
        close = dollar_paren_end(s, i);
      } else {
        int k = i + 2;
        while (k < n && cp[k] != '}') ++k;
        close = (k < n) ? k + 1 : -1;
      }
      if (close >= 0) {
        kind = HX_SUBST;
        j = close;
        emit(s, kind, i, j, quote, charge);
        if (s->exceeded) return 0;
        i = j;
        continue;
      } else if (f->stop_unterminated) {
        emit(s, HX_SUBST, i, -1, quote, 0);
        return 0;
      }
    }

    emit(s, kind, i, j, quote, charge);
    if (s->exceeded) return 0;
    if (kind == HX_QUOTE) quote = quote ? 0 : (int)ch;
    i = j;
  }
  return 0;
}

int hx_scan_cp(const uint32_t *cp, int n, const hx_scan_flags *f, int budget,
               hx_step *out, int cap, int *needed, int *exceeded, int *remaining) {
  Sink s;
  s.cp = cp;
  s.n = n;
  s.f = f;
  s.out = out;
  s.cap = cap;
  s.count = 0;
  s.overflow = 0;
  s.budget = budget;
  s.exceeded = 0;

  scan_shell(&s, f->start, f->end);

  if (needed) *needed = s.count;
  if (exceeded) *exceeded = s.exceeded;
  if (remaining) *remaining = s.budget;
  if (s.overflow) return -1;
  return s.count;
}
