#ifndef HX_NORMALIZE_H
#define HX_NORMALIZE_H

#include <stdint.h>

// approval_ansi_c.expand_ansi_c_quotes: $'...' -> plain single-quoted literal.
// Input/output are code points; the caller owns the returned buffer (malloc).
uint32_t *hx_expand_ansi_c(const uint32_t *cp, int n, int *out_len);

#endif
