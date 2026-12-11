// P4: _lower_preserving_flags — lowercase every whitespace-separated token except
// those starting with '-' so case-dependent flags stay distinguishable.
//
// Python: ''.join(t if t.startswith('-') else t.lower() for t in re.split(r'(\s+)', command))
// Splitting on the separator-keeping regex means the separators themselves are
// retained verbatim.
//
// Lowercasing uses utf8proc's simple case mapping (one code point in, one out),
// which matches Python's str.lower() for ASCII and for ordinary Unicode text but
// NOT for full case mappings such as U+0130 (İ -> "i" + U+0307). That divergence is
// reported by tools/ab_lower.py rather than hidden.
#include "normalize.h"

#include <stdlib.h>

#include "utf8proc.h"

#include "lower_full.inc"

static int cp_is_space(uint32_t c) {
  if (c == ' ' || (c >= 0x09 && c <= 0x0D)) return 1;
  if (c == 0x85 || c == 0xA0 || c == 0x1680) return 1;
  if (c >= 0x2000 && c <= 0x200A) return 1;
  if (c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000) return 1;
  return 0;
}

uint32_t *hx_lower_preserving_flags(const uint32_t *cp, int n, int *out_len) {
  // Room for full-mapping expansions (a rare code point may become several).
  uint32_t *out = (uint32_t *)malloc(sizeof(uint32_t) * (size_t)(n * 2 + 8));
  int w = 0;
  int i = 0;
  while (i < n) {
    if (cp_is_space(cp[i])) {
      out[w++] = cp[i];
      ++i;
      continue;
    }
    int start = i;
    while (i < n && !cp_is_space(cp[i])) ++i;
    if (cp[start] == '-') {
      for (int k = start; k < i; ++k) out[w++] = cp[k];
    } else {
      for (int k = start; k < i; ++k) {
        int expanded = 0;
        for (unsigned t = 0; t < HX_FULL_LOWER_COUNT; ++t) {
          if (k_full_lower[t].cp != cp[k]) continue;
          // Decode the table's UTF-8 expansion into code points.
          const unsigned char *b = (const unsigned char *)k_full_lower[t].utf8;
          while (*b) {
            uint32_t v = *b;
            int extra = (v < 0x80) ? 0 : ((v & 0xE0) == 0xC0 ? 1 : ((v & 0xF0) == 0xE0 ? 2 : 3));
            v = (extra == 0) ? v : (v & (0x3F >> extra));
            for (int q = 1; q <= extra; ++q) v = (v << 6) | (b[q] & 0x3F);
            out[w++] = v;
            b += extra + 1;
          }
          expanded = 1;
          break;
        }
        if (!expanded) {
          out[w++] = (uint32_t)utf8proc_tolower((utf8proc_int32_t)cp[k]);
        }
      }
    }
  }
  *out_len = w;
  return out;
}
