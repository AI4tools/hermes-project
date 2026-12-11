// P4.1: expand_ansi_c_quotes in C — rewrites each shell-recognised $'...' span into
// a plain single-quoted literal with its escapes decoded, so the quote-aware
// scanners see the words the shell would actually run.
//
// Mirrors tools/approval_ansi_c.py: contexts are "u" (unquoted), '"' (double
// quotes), "(" ($(...) opened inside double quotes, with paren depth) and "`"
// (backtick opened inside double quotes). Work as code points so offsets line up
// with Python's str indexing later in the pipeline.
#include "normalize.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
  uint32_t *buf;
  int len;
  int cap;
} Out;

static void out_push(Out *o, uint32_t cp) {
  if (o->len + 1 >= o->cap) {
    o->cap = o->cap ? o->cap * 2 : 64;
    o->buf = (uint32_t *)realloc(o->buf, sizeof(uint32_t) * (size_t)o->cap);
  }
  o->buf[o->len++] = cp;
}

static void out_push_str(Out *o, const char *ascii) {
  for (const char *p = ascii; *p; ++p) out_push(o, (uint32_t)(unsigned char)*p);
}

static int cp_is_space(uint32_t c) {
  if (c == ' ' || (c >= 0x09 && c <= 0x0D)) return 1;
  if (c == 0x85 || c == 0xA0 || c == 0x1680) return 1;
  if (c >= 0x2000 && c <= 0x200A) return 1;
  if (c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000) return 1;
  return 0;
}

// tools/approval_ansi_c._is_shell_comment_start
static int is_comment_start(const uint32_t *cp, int n, int index) {
  if (index < 0 || index >= n || cp[index] != '#') return 0;
  if (index == 0) return 1;
  uint32_t prev = cp[index - 1];
  if (!(cp_is_space(prev) || prev == ';' || prev == '&' || prev == '|' || prev == '(' ||
        prev == ')' || prev == '<' || prev == '>'))
    return 0;
  int j = index - 2;
  while (j >= 0 && cp[j] == '\\') --j;
  return ((index - 2 - j) % 2) == 0;
}

// _skip_continuations: skip "\<newline>" runs starting at i.
static int skip_continuations(const uint32_t *cp, int n, int i) {
  while (i + 1 < n && cp[i] == '\\' && cp[i + 1] == '\n') i += 2;
  return i;
}

static int hex_val(uint32_t c) {
  if (c >= '0' && c <= '9') return (int)(c - '0');
  if (c >= 'a' && c <= 'f') return (int)(c - 'a' + 10);
  if (c >= 'A' && c <= 'F') return (int)(c - 'A' + 10);
  return -1;
}

// _decode_escape for one "\X..." sequence starting at i; returns the index after it.
static int decode_escape(const uint32_t *cp, int n, int i, Out *body) {
  if (i + 1 >= n) {
    out_push(body, cp[i]);
    return i + 1;
  }
  uint32_t k = cp[i + 1];
  int j = i + 2;

  if (k == 'x' || k == 'u' || k == 'U') {
    int maxlen = (k == 'x') ? 2 : (k == 'u' ? 4 : 8);
    uint32_t code = 0;
    int used = 0;
    while (used < maxlen && j < n && hex_val(cp[j]) >= 0) {
      code = code * 16u + (uint32_t)hex_val(cp[j]);
      ++used;
      ++j;
    }
    if (used == 0) { out_push_str(body, "\\");
      out_push(body, k);
      return i + 2; }
    // bash emits surrogates as raw bytes; keep them encoded.
    if (code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF)) {
      out_push(body, code);
    } else {
      out_push_str(body, "\\");
      out_push(body, k);
      for (int t = j - used; t < j; ++t) out_push(body, cp[t]);
    }
    return j;
  }

  if (k >= '0' && k <= '7') {
    // The first octal digit is the one after the backslash.
    uint32_t code = (uint32_t)(k - '0');
    int used = 1;
    while (used < 3 && j < n && cp[j] >= '0' && cp[j] <= '7') {
      code = code * 8u + (uint32_t)(cp[j] - '0');
      ++used;
      ++j;
    }
    out_push(body, code & 0xFF);
    return j;
  }

  if (k == 'c' && j < n) {
    out_push(body, (uint32_t)(cp[j] & 0x1F));
    return j + 1;
  }

  switch (k) {
    case 'a': out_push(body, 7); break;
    case 'b': out_push(body, 8); break;
    case 'e': case 'E': out_push(body, 27); break;
    case 'f': out_push(body, 12); break;
    case 'n': out_push(body, 10); break;
    case 'r': out_push(body, 13); break;
    case 't': out_push(body, 9); break;
    case 'v': out_push(body, 11); break;
    case '\\': out_push(body, '\\'); break;
    case '\'': out_push(body, '\''); break;
    case '"': out_push(body, '"'); break;
    case '?': out_push(body, '?'); break;
    default:
      // Unknown escape: the original text is kept verbatim.
      out_push(body, '\\');
      out_push(body, k);
      return i + 2;
  }
  return i + 2;
}

// _single_quoted: decode the body, cut at the first NUL, and re-quote with '"'"' glue.
static void emit_single_quoted(const uint32_t *cp, int n, int start, int end, Out *out) {
  Out body = {0};
  int i = start;
  while (i < end) {
    if (cp[i] == '\\') {
      i = decode_escape(cp, end, i, &body);
      continue;
    }
    out_push(&body, cp[i]);
    ++i;
  }
  out_push(out, '\'');
  for (int k = 0; k < body.len; ++k) {
    if (body.buf[k] == 0) break;  // bash ends the string at a decoded NUL
    if (body.buf[k] == '\'') out_push_str(out, "'\"'\"'");
    else out_push(out, body.buf[k]);
  }
  out_push(out, '\'');
  free(body.buf);
}

// _ansi_c_span_end: (?:\\\\.|[^'\\\\])*' from start+2 -> index after the closing quote
static int ansi_c_span_end(const uint32_t *cp, int n, int start) {
  int i = start + 2;
  while (i < n) {
    if (cp[i] == '\\') {
      if (i + 1 >= n) return -1;
      i += 2;
      continue;
    }
    if (cp[i] == '\'') return i + 1;
    ++i;
  }
  return -1;
}

static int step(const uint32_t *cp, int n, int i, int *stack, int *depth, Out *out) {
  // context codes: 0 unquoted, 1 double-quote, 2 dollar-paren, 3 backtick
  int ctx = stack[*depth];
  uint32_t ch = cp[i];

  if (i + 1 < n && cp[i] == '\\' && cp[i + 1] == '\n') return i + 2;  // continuation
  if (ch == '\\') {
    // A backslash and the character it escapes are emitted as a pair; the escape is
    // resolved later in the pipeline (the escape-strip step), not here.
    if (i + 1 < n) {
      out_push(out, ch);
      out_push(out, cp[i + 1]);
      return i + 2;
    }
    out_push(out, ch);
    return i + 1;
  }
  int after = (ch == '$') ? skip_continuations(cp, n, i + 1) : i + 1;
  uint32_t following = (after < n) ? cp[after] : 0;

  if (ch == '$' && following == '$') {
    out_push_str(out, "$$");
    return after + 1;
  }

  if (ctx == 1) {
    if (ch == '"') {
      --(*depth);
    } else if ((ch == '$' && following == '(') || ch == '`') {
      ++(*depth);
      stack[*depth] = (ch == '$') ? 2 : 3;
      out_push_str(out, (ch == '$') ? "$(" : "`");
      return (ch == '$') ? after + 1 : i + 1;
    }
    out_push(out, ch);
    return i + 1;
  }

  if (ch == '$' && following == '\'' ) {
    int end = ansi_c_span_end(cp, n, after - 1);
    if (end > 0) {
      emit_single_quoted(cp, n, after + 1, end - 1, out);
      return end;
    }
  }
  if (ch == '$' && following == '"') return after;
  if (ch == '\'') {
    int end = i + 1;
    while (end < n && cp[end] != '\'') ++end;
    if (end < n) ++end;
    for (int k = i; k < end; ++k) out_push(out, cp[k]);
    return end;
  }
  if (ch == '#' && is_comment_start(cp, n, i)) {
    int end = i;
    while (end < n && cp[end] != '\n') ++end;
    for (int k = i; k < end; ++k) out_push(out, cp[k]);
    return end;
  }
  if (ch == '"') {
    ++(*depth);
    stack[*depth] = 1;
  } else if (ctx == 3 && ch == '`') {
    --(*depth);
  } else if (ctx == 2 && ch == '(') {
    out_push(out, ch);
    return i + 1;
  } else if (ctx == 2 && ch == ')') {
    --(*depth);
  }
  out_push(out, ch);
  return i + 1;
}

uint32_t *hx_expand_ansi_c(const uint32_t *cp, int n, int *out_len) {
  Out out = {0};
  int *stack = (int *)malloc(sizeof(int) * (size_t)(n + 4));
  int depth = 0;
  stack[0] = 0;
  int i = 0;
  while (i < n) i = step(cp, n, i, stack, &depth, &out);
  free(stack);
  *out_len = out.len;
  return out.buf;
}
