// CLI: mask quoted newlines per record. Records are NUL-separated (not newline
// separated) because the whole point is to preserve/handle newlines.
#include <fcntl.h>
#include <io.h>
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
    for (int k = 1; k <= extra; ++k) c = (c << 6) | (src[i + (size_t)k] & 0x3F);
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

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: mask_qnl INFILE   (records separated by NUL)\n");
    return 2;
  }
  // Records carry newlines verbatim: stdout must not translate LF to CRLF.
  _setmode(_fileno(stdout), _O_BINARY);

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
  size_t pos = 0;
  while (pos < rd) {
    size_t len = 0;
    while (pos + len < rd && blob[pos + len] != 0) ++len;
    if (len) {
      int n = decode_utf8(blob + pos, len, cps);
      int outlen = 0;
      uint32_t *out = hx_mask_quoted_newlines(cps, n, &outlen);
      emit(out, outlen, stdout);
      fputc(0, stdout);
      free(out);
    } else {
      fputc(0, stdout);
    }
    pos += len + 1;
  }
  free(cps);
  free(blob);
  return 0;
}
