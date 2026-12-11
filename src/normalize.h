#ifndef HX_NORMALIZE_H
#define HX_NORMALIZE_H

#include <stdint.h>

// approval_ansi_c.expand_ansi_c_quotes: $'...' -> plain single-quoted literal.
// Input/output are code points; the caller owns the returned buffer (malloc).
uint32_t *hx_expand_ansi_c(const uint32_t *cp, int n, int *out_len);

// approval_home_fold._fold_home_prefixes: fold each spelling prefix to *replacement*.
// Spellings and replacement are code points supplied by the caller (Python resolves
// HOME/HERMES_HOME and the MSYS/variable spellings; C only folds text).
uint32_t *hx_fold_home(const uint32_t *cp, int n, const uint32_t *const *spellings,
                       const int *spelling_lens, int spelling_count, const uint32_t *replacement,
                       int replacement_len, int *out_len);

// _lower_preserving_flags: lowercase tokens except dash-prefixed flags.
uint32_t *hx_lower_preserving_flags(const uint32_t *cp, int n, int *out_len);

// _mask_quoted_newlines: quoted raw newlines become spaces (subst bodies stay live).
uint32_t *hx_mask_quoted_newlines(const uint32_t *cp, int n, int *out_len);

// _dequoted_escape: bytes a backslash escape leaves after quote removal.
int hx_dequote_escape(uint32_t ch, int quote, uint32_t *out);

#endif
