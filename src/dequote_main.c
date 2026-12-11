// CLI: exhaustive check of _dequoted_escape over every code point in [0, max] and
// the three quote contexts. Prints "cp quote -> result" lines (result hex-encoded)
// so the Python side can diff without any encoding ambiguity.
#include <stdio.h>
#include <stdlib.h>

#include "normalize.h"

int main(int argc, char **argv) {
  int max_cp = (argc > 1) ? atoi(argv[1]) : 0x2FF;
  const int quotes[3] = {0, 0x27, 0x22};
  const char *names[3] = {"none", "single", "double"};

  for (int q = 0; q < 3; ++q) {
    for (int cp = 0; cp <= max_cp; ++cp) {
      if (cp >= 0xD800 && cp <= 0xDFFF) continue;
      uint32_t out[2] = {0, 0};
      int n = hx_dequote_escape((uint32_t)cp, quotes[q], out);
      printf("%d %s", cp, names[q]);
      for (int k = 0; k < n; ++k) printf(" %X", out[k]);
      printf("\n");
    }
  }
  return 0;
}
