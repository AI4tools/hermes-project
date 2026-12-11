// P4: _dequoted_escape — what a backslash escape leaves after shell quote removal.
//
// Python:
//   if char == "\n": return ""
//   return char if quote is None or char in '$`"\\' else "\\" + char
//
// Returns the number of code points written to out[0..1).
#include "normalize.h"

int hx_dequote_escape(uint32_t ch, int quote, uint32_t *out) {
  if (ch == '\n') return 0;
  int keep_bare = (quote == 0) || ch == '$' || ch == '`' || ch == '"' || ch == '\\';
  if (keep_bare) {
    out[0] = ch;
    return 1;
  }
  out[0] = '\\';
  out[1] = ch;
  return 2;
}
