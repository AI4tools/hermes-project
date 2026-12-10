// Native twin of tools/approval_parser_budget._scan_shell — code-point based.
//
// Why code points and not bytes: Python indexes `str` by character, so every
// offset the detector hands around is a code-point offset. Scanning UTF-8 bytes
// shifts every index as soon as a command contains a hidden/bidi character, which
// is exactly what the obfuscation tests exercise. The caller therefore passes
// U+... code points (from PyUnicode / utf-32-le) and gets code-point offsets back.
//
// Budget: the Python loop spends one unit per lexed step (plus the charge a
// backtick span applies) and raises ParserBudgetExceeded at the first step it
// cannot afford — that is what keeps a hostile input linear. The native scan
// therefore takes *budget* and stops at the same step, reporting `exceeded`.
#ifndef HX_SHELL_SCAN_H
#define HX_SHELL_SCAN_H

#include <stdint.h>

typedef struct {
  int start;
  int end;             // -1 => n
  int subst_u;
  int subst_q;
  int brace;
  int comments;
  int stop_unterminated;
  int naive_backtick;
} hx_scan_flags;

enum { HX_CHAR = 0, HX_ESC = 1, HX_QUOTE = 2, HX_SUBST = 3, HX_COMMENT = 4 };

typedef struct {
  int kind;
  int i;
  int j;       // -1 marks an unterminated substitution (stop_unterminated)
  int quote;   // 0, '\'' or '"'
  int charge;  // extra budget units the Python scanner charges at this step
} hx_step;

// Returns the number of steps written into out[0..cap). When the result would not
// fit, returns -1 and stores the required count in *needed.
// *exceeded is set to 1 when the budget ran out mid-scan (Python would raise
// there); *remaining holds the budget left afterwards.
int hx_scan_cp(const uint32_t *cp, int n, const hx_scan_flags *f, int budget,
               hx_step *out, int cap, int *needed, int *exceeded, int *remaining);

#endif
