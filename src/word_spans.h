#ifndef HX_WORD_SPANS_H
#define HX_WORD_SPANS_H

#include <stdint.h>

// Raw command-start offsets (code points) for a whole command: the native twin of
// approval_detection._iter_shell_command_starts' scanning half. Python still applies
// whitespace skipping, de-duplication, comment skipping and transition words.
// Returns the count, or -1 when *out is too small (*needed holds the requirement).
int hx_command_starts(const uint32_t *cp, int n, int budget, int *out, int cap,
                      int *needed, int *exceeded, int *remaining);

// approval_detection._read_shell_word: raw word bounds at *pos* (code points).
int hx_read_word(const uint32_t *cp, int n, int pos, int *out_start, int *out_end);

// approval_detection._skip_shell_whitespace
int hx_skip_whitespace(const uint32_t *cp, int n, int pos);

#endif
