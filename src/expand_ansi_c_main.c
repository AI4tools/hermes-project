// CLI: expand ANSI-C quoting ($'...') per line, so it can be diffed against
// tools/approval_ansi_c.expand_ansi_c_quotes.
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

static void encode_utf8(const uint32_t *cp, int n, FILE *f) {
  for (int i = 0; i < n; ++i) {
    uint32_t c = cp[i];
    if (c < 0x80) fputc((int)c, f);
    else if (c < 0x800) {
      fputc((int)(0xC0 | (c >> 6)), f);
      fputc((int)(0x80 | (c & 0x3F)), f);
    } else if (c < 0x10000) {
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

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: expand_ansi_c CORPUS\n");
    return 2;
  }
  FILE *f = fopen(argv[1], "rb");
  if (!f) {
    fprintf(stderr, "cannot open %s\n", argv[1]);
    return 1;
  }
  fseek(f, 0, SEEK_END);
  long size = ftell(f);
  fseek(f, 0, SEEK_SET);
  unsigned char *blob = (unsigned char *)malloc((size_t)size + 1);
  size_t rd = fread(blob, 1, (size_t)size, f);
  blob[rd] = 0;
  fclose(f);

  uint32_t *cps = (uint32_t *)malloc(sizeof(uint32_t) * (rd + 8));
  char *line = (char *)blob;
  while (line && *line) {
    char *nl = strchr(line, '\n');
    size_t len = nl ? (size_t)(nl - line) : strlen(line);
    while (len > 0 && line[len - 1] == '\r') --len;
    if (len > 0) {
      int n = decode_utf8((const unsigned char *)line, len, cps);
      int outlen = 0;
      uint32_t *out = hx_expand_ansi_c(cps, n, &outlen);
      encode_utf8(out, outlen, stdout);
      fputc('\n', stdout);
      free(out);
    }
    if (!nl) break;
    line = nl + 1;
  }
  free(cps);
  free(blob);
  return 0;
}
