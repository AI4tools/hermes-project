// P4.1 spike: is utf8proc's NFKC the same function Python's unicodedata.normalize
// applies? Reads one command per line, prints the NFKC form, so the Python side can
// diff it against unicodedata.normalize("NFKC", line) directly.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "utf8proc.h"

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: nfkc_check CORPUS\n");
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
  char *blob = (char *)malloc((size_t)size + 1);
  size_t rd = fread(blob, 1, (size_t)size, f);
  blob[rd] = 0;
  fclose(f);

  char *line = blob;
  while (line && *line) {
    char *nl = strchr(line, '\n');
    size_t len = nl ? (size_t)(nl - line) : strlen(line);
    while (len > 0 && line[len - 1] == '\r') --len;

    if (len > 0) {
      // utf8proc 2.9's NFKC takes a NUL-terminated string and returns malloc'd UTF-8.
      char *tmp = (char *)malloc(len + 1);
      memcpy(tmp, line, len);
      tmp[len] = 0;
      utf8proc_uint8_t *out = utf8proc_NFKC((const utf8proc_uint8_t *)tmp);
      free(tmp);
      if (!out) {
        printf("!error\n");
      } else {
        fwrite(out, 1, strlen((const char *)out), stdout);
        fputc('\n', stdout);
        free(out);
      }
    }

    if (!nl) break;
    line = nl + 1;
  }

  free(blob);
  return 0;
}
