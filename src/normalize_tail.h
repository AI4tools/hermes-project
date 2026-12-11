#ifndef HX_NORMALIZE_TAIL_H
#define HX_NORMALIZE_TAIL_H

#define PCRE2_CODE_UNIT_WIDTH 8
#define PCRE2_STATIC
#include "pcre2.h"

// Compose-step helpers shared with the full pipeline (src/normalize.c).
pcre2_code *hx_ansi_code(void);
pcre2_code *hx_ifs_code(void);
void hx_tail_init(const char *ansi_pattern, const char *ifs_pattern);
pcre2_code *hx_compile_regex(const char *pattern);
char *hx_replace_all(pcre2_code *code, const char *in, const char *rep);
char *hx_collapse_continuations(const char *in);
char *hx_strip_backslash_escapes(const char *in);
char *hx_strip_empty_quotes(const char *in);
char *hx_normalize_tail(const char *in);

#endif
