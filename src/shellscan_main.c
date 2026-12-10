// CLI: `hxs shellscan --corpus FILE [--start N|--start-half] [--subst uq]
//                          [--brace] [--comments] [--stop] [--naive]
//                          [--budget N] [--repeat K] [--quiet]`
//
// Reads UTF-8, scans code points, prints one line per command:
// `<steps> [exceeded]` where <steps> is `kind:i:j:quote:charge` joined by spaces.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "shell_scan.h"

static int has(const char *s, char c) { return s && strchr(s, c) != NULL; }

// Minimal UTF-8 -> code point decode; invalid bytes become U+FFFD, matching
// Python's errors='replace' behaviour closely enough for command text.
static int decode_utf8(const unsigned char *src, size_t len, uint32_t *out) {
  size_t i = 0, w = 0;
  while (i < len) {
    unsigned char b = src[i];
    uint32_t c;
    int extra;
    if (b < 0x80) { c = b; extra = 0; }
    else if ((b & 0xE0) == 0xC0) { c = b & 0x1F; extra = 1; }
    else if ((b & 0xF0) == 0xE0) { c = b & 0x0F; extra = 2; }
    else if ((b & 0xF8) == 0xF0) { c = b & 0x07; extra = 3; }
    else { out[w++] = 0xFFFD; ++i; continue; }
    if (i + (size_t)extra >= len && extra) {
      out[w++] = 0xFFFD;
      break;
    }
    for (int k = 1; k <= extra; ++k) {
      unsigned char cont = src[i + (size_t)k];
      if ((cont & 0xC0) != 0x80) { c = 0xFFFD; break; }
      c = (c << 6) | (cont & 0x3F);
    }
    out[w++] = c;
    i += (size_t)extra + 1;
  }
  return (int)w;
}

int main(int argc, char **argv) {
  const char *corpus = NULL;
  const char *subst = "";
  int start = 0, brace = 0, comments = 0, stop = 0, naive = 0, repeat = 1;
  int start_half = 0, quiet = 0, budget = -1;

  for (int k = 1; k < argc; ++k) {
    if (!strcmp(argv[k], "shellscan")) continue;
    if (!strcmp(argv[k], "--corpus") && k + 1 < argc) corpus = argv[++k];
    else if (!strcmp(argv[k], "--start") && k + 1 < argc) start = atoi(argv[++k]);
    else if (!strcmp(argv[k], "--subst") && k + 1 < argc) subst = argv[++k];
    else if (!strcmp(argv[k], "--brace")) brace = 1;
    else if (!strcmp(argv[k], "--comments")) comments = 1;
    else if (!strcmp(argv[k], "--stop")) stop = 1;
    else if (!strcmp(argv[k], "--naive")) naive = 1;
    else if (!strcmp(argv[k], "--start-half")) start_half = 1;
    else if (!strcmp(argv[k], "--quiet")) quiet = 1;
    else if (!strcmp(argv[k], "--budget") && k + 1 < argc) budget = atoi(argv[++k]);
    else if (!strcmp(argv[k], "--repeat") && k + 1 < argc) repeat = atoi(argv[++k]);
    else {
      fprintf(stderr, "unknown arg: %s\n", argv[k]);
      return 2;
    }
  }
  if (!corpus) {
    fprintf(stderr, "usage: hxs shellscan --corpus FILE [flags]\n");
    return 2;
  }

  FILE *f = fopen(corpus, "rb");
  if (!f) {
    fprintf(stderr, "cannot open %s\n", corpus);
    return 1;
  }
  fseek(f, 0, SEEK_END);
  long size = ftell(f);
  fseek(f, 0, SEEK_SET);
  if (size <= 0) {
    fclose(f);
    return 0;
  }
  unsigned char *blob = (unsigned char *)malloc((size_t)size + 1);
  if (!blob) {
    fclose(f);
    return 1;
  }
  size_t rd = fread(blob, 1, (size_t)size, f);
  blob[rd] = 0;
  fclose(f);

  hx_scan_flags flags;
  memset(&flags, 0, sizeof(flags));
  flags.start = start;
  flags.end = -1;
  flags.subst_u = has(subst, 'u');
  flags.subst_q = has(subst, 'q');
  flags.brace = brace;
  flags.comments = comments;
  flags.stop_unterminated = stop;
  flags.naive_backtick = naive;

  int cps_cap = (int)rd + 8;
  uint32_t *cps = (uint32_t *)malloc(sizeof(uint32_t) * (size_t)cps_cap);
  int bufcap = 1 << 16;
  hx_step *steps = (hx_step *)malloc(sizeof(hx_step) * (size_t)bufcap);
  if (!cps || !steps) {
    free(blob);
    free(cps);
    free(steps);
    return 1;
  }

  long total_steps = 0;
  char *line = (char *)blob;
  while (line && *line) {
    char *nl = strchr(line, '\n');
    size_t len = nl ? (size_t)(nl - line) : strlen(line);
    while (len > 0 && (line[len - 1] == '\r')) --len;

    if (len > 0) {
      int n = decode_utf8((const unsigned char *)line, len, cps);
      int needed = 0, exceeded = 0, remaining = 0;
      if (start_half) flags.start = n / 2;
      int got = hx_scan_cp(cps, n, &flags, budget, steps, bufcap, &needed, &exceeded, &remaining);
      if (got < 0) {
        hx_step *bigger = (hx_step *)realloc(steps, sizeof(hx_step) * (size_t)needed);
        if (!bigger) return 1;
        steps = bigger;
        bufcap = needed;
        got = hx_scan_cp(cps, n, &flags, budget, steps, bufcap, &needed, &exceeded, &remaining);
        if (got < 0) return 1;
      }
      if (quiet) {
        total_steps += (long)got * repeat;
      } else {
        for (int r = 0; r < repeat; ++r) {
          for (int k = 0; k < got; ++k) {
            printf("%s%d:%d:%d:%d:%d", k ? " " : "", steps[k].kind, steps[k].i, steps[k].j,
                   steps[k].quote, steps[k].charge);
          }
          printf("%s", exceeded ? " !exceeded" : "");
          printf("\n");
        }
      }
    }

    if (!nl) break;
    line = nl + 1;
  }

  if (quiet) printf("steps=%ld%c", total_steps, 10);
  free(steps);
  free(cps);
  free(blob);
  return 0;
}
