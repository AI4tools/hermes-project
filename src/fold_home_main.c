// CLI harness for hx_fold_home: reads `spellings<TAB>command` lines (spellings joined
// by '|') and prints the folded command, so the Python side can diff it against
// approval_home_fold._rewrite_resolved_* under the same spelling list.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "normalize.h"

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
    int bad = 0;
    for (int k = 1; k <= extra; ++k) {
      if (i + (size_t)k >= len || (src[i + (size_t)k] & 0xC0) != 0x80) { bad = 1; break; }
      c = (c << 6) | (src[i + (size_t)k] & 0x3F);
    }
    if (bad) { out[w++] = 0xFFFD; ++i; continue; }
    out[w++] = c;
    i += (size_t)extra + 1;
  }
  return (int)w;
}

static void emit(const uint32_t *cp, int n, FILE *f) {
  for (int i = 0; i < n; ++i) {
    uint32_t c = cp[i];
    if (c < 0x80) fputc((int)c, f);
    else if (c < 0x800) { fputc((int)(0xC0 | (c >> 6)), f); fputc((int)(0x80 | (c & 0x3F)), f); }
    else if (c < 0x10000) {
      fputc((int)(0xE0 | (c >> 12)), f);
      fputc((int)(0x80 | ((c >> 6) & 0x3F)), f);
      fputc((int)(0x80 | (c & 0x3F)), f);
    } else {
      fputc((int)(0xF0 | (c >> 18)), f);
      fputc((int)(0x80 | ((c >> 12) & 0x3F)), f);
      fputc((int)(0x80 | ((c >> 6) & 0x3F)), f);
      fputc((int)(0x80 | (c & 0x3F)), f);
    }
  }
}

#define MAX_SPELLINGS 48
#define MAX_LEN 8192

int main(int argc, char **argv) {
  if (argc < 3) {
    fprintf(stderr, "usage: fold_home <replacement> INFILE\n");
    return 2;
  }
  uint32_t repl[MAX_LEN];
  int repl_len = decode_utf8((const unsigned char *)argv[1], strlen(argv[1]), repl);

  FILE *f = fopen(argv[2], "rb");
  if (!f) {
    fprintf(stderr, "cannot open %s\n", argv[2]);
    return 1;
  }

  static char line[MAX_LEN * 4];
  uint32_t cmd[MAX_LEN], spbuf[MAX_SPELLINGS][MAX_LEN];
  const uint32_t *sp[MAX_SPELLINGS];
  int sp_len[MAX_SPELLINGS];

  while (fgets(line, sizeof(line), f)) {
    size_t len = strlen(line);
    while (len > 0 && (line[len - 1] == '\n' || line[len - 1] == '\r')) line[--len] = 0;
    if (!len) continue;
    char *tab = strchr(line, '\t');
    if (!tab) continue;
    *tab = 0;
    const char *spellings = line, *command = tab + 1;

    int n_sp = 0;
    char *work = strdup(spellings);
    for (char *tok = strtok(work, "|"); tok && n_sp < MAX_SPELLINGS; tok = strtok(NULL, "|")) {
      sp_len[n_sp] = decode_utf8((const unsigned char *)tok, strlen(tok), spbuf[n_sp]);
      sp[n_sp] = spbuf[n_sp];
      ++n_sp;
    }
    free(work);

    int c_len = decode_utf8((const unsigned char *)command, strlen(command), cmd);
    int out_len = 0;
    uint32_t *out = hx_fold_home(cmd, c_len, sp, sp_len, n_sp, repl, repl_len, &out_len);
    emit(out, out_len, stdout);
    fputc('\n', stdout);
    free(out);
  }
  fclose(f);
  return 0;
}
