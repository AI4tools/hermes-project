// P4.1 assembly: _normalize_command_for_detection in C, same order as Python.
//
//   expand_ansi_c_quotes -> strip_ansi -> drop NUL -> NFKC ->
//   collapse backslash-newline -> fold HERMES_HOME -> fold user home ->
//   strip backslash escapes -> strip empty quotes -> collapse $IFS
//
// NFKC comes from utf8proc and the home spellings come from Python, so nothing
// environment-dependent is re-implemented here.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "normalize.h"
#include "normalize_tail.h"
#include "utf8proc.h"

static void utf8_to_cp(const char *s, uint32_t **out, int *out_len) {
  int cap = (int)strlen(s) + 1;
  uint32_t *cp = (uint32_t *)malloc(sizeof(uint32_t) * (size_t)cap);
  int w = 0;
  const unsigned char *p = (const unsigned char *)s;
  while (*p) {
    uint32_t c = *p;
    int extra = (c < 0x80) ? 0 : ((c & 0xE0) == 0xC0 ? 1 : ((c & 0xF0) == 0xE0 ? 2 : ((c & 0xF8) == 0xF0 ? 3 : -1)));
    if (extra < 0) { ++p; continue; }
    uint32_t v = (extra == 0) ? c : (c & (0x3F >> extra));
    for (int k = 1; k <= extra; ++k) {
      if (!p[k]) { extra = -1; break; }
      v = (v << 6) | (p[k] & 0x3F);
    }
    if (extra < 0) break;
    cp[w++] = v;
    p += extra + 1;
  }
  *out = cp;
  *out_len = w;
}

static char *cp_to_utf8(const uint32_t *cp, int n) {
  size_t cap = (size_t)n * 4 + 8;
  char *s = (char *)malloc(cap);
  size_t w = 0;
  for (int i = 0; i < n; ++i) {
    uint32_t c = cp[i];
    if (c < 0x80) s[w++] = (char)c;
    else if (c < 0x800) {
      s[w++] = (char)(0xC0 | (c >> 6));
      s[w++] = (char)(0x80 | (c & 0x3F));
    } else if (c < 0x10000) {
      s[w++] = (char)(0xE0 | (c >> 12));
      s[w++] = (char)(0x80 | ((c >> 6) & 0x3F));
      s[w++] = (char)(0x80 | (c & 0x3F));
    } else {
      s[w++] = (char)(0xF0 | (c >> 18));
      s[w++] = (char)(0x80 | ((c >> 12) & 0x3F));
      s[w++] = (char)(0x80 | ((c >> 6) & 0x3F));
      s[w++] = (char)(0x80 | (c & 0x3F));
    }
  }
  s[w] = 0;
  return s;
}

// Drop NUL code points, then NFKC the whole string.
static char *nfkc_drop_nul(const char *in) {
  size_t n = strlen(in);
  char *tmp = (char *)malloc(n + 1);
  size_t w = 0;
  for (size_t i = 0; i < n; ++i)
    if (in[i] != 0) tmp[w++] = in[i];
  tmp[w] = 0;
  utf8proc_uint8_t *norm = utf8proc_NFKC((const utf8proc_uint8_t *)tmp);
  free(tmp);
  if (!norm) return strdup(in);
  char *out = strdup((const char *)norm);
  free(norm);
  return out;
}

static char *fold_spellings(const char *in, char **spellings, int n_sp, const char *replacement) {
  if (n_sp <= 0) return strdup(in);
  uint32_t *cp = NULL;
  int n = 0;
  utf8_to_cp(in, &cp, &n);

  const uint32_t *sp_ptrs[64];
  int sp_lens[64];
  uint32_t *sp_bufs[64];
  int used = 0;
  for (int k = 0; k < n_sp && used < 64; ++k) {
    if (!spellings[k] || !spellings[k][0]) continue;
    utf8_to_cp(spellings[k], &sp_bufs[used], &sp_lens[used]);
    sp_ptrs[used] = sp_bufs[used];
    ++used;
  }

  uint32_t *repl = NULL;
  int repl_len = 0;
  utf8_to_cp(replacement, &repl, &repl_len);

  int out_len = 0;
  uint32_t *folded = hx_fold_home(cp, n, sp_ptrs, sp_lens, used, repl, repl_len, &out_len);
  char *out = cp_to_utf8(folded, out_len);

  free(folded);
  free(repl);
  free(cp);
  for (int k = 0; k < used; ++k) free(sp_bufs[k]);
  return out;
}

char *hx_normalize(const char *command, const char *ansi_pattern, const char *ifs_pattern,
                   char **hermes_spellings, int n_hermes, const char *hermes_replacement,
                   char **user_spellings, int n_user, const char *user_replacement) {
  hx_tail_init(ansi_pattern, ifs_pattern);

  uint32_t *cp = NULL;
  int n = 0;
  utf8_to_cp(command, &cp, &n);
  int expanded_len = 0;
  uint32_t *expanded = hx_expand_ansi_c(cp, n, &expanded_len);
  char *step = cp_to_utf8(expanded, expanded_len);
  free(expanded);
  free(cp);

  char *a = hx_replace_all(hx_ansi_code(), step, "");  // strip_ansi
  free(step);
  char *b = nfkc_drop_nul(a);
  free(a);
  char *c = hx_collapse_continuations(b);
  free(b);
  char *d = fold_spellings(c, hermes_spellings, n_hermes, hermes_replacement);
  free(c);
  char *e = fold_spellings(d, user_spellings, n_user, user_replacement);
  free(d);
  char *f = hx_strip_backslash_escapes(e);
  free(e);
  char *g = hx_strip_empty_quotes(f);
  free(f);
  char *h = hx_replace_all(hx_ifs_code(), g, " ");  // $IFS collapse
  free(g);
  return h;
}
