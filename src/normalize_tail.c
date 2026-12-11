// P4.1: the regex-only tail of _normalize_command_for_detection, in C.
//
// Python order (each step sees the previous one's output):
//   1 strip_ansi                     ANSI escape sequences removed
//   2 backslash-newline collapse     re.sub(r'\\\r?\n', '')
//   3 backslash-escape strip         re.sub(r'\\([^\n])', r'\1')
//   4 empty-string literal strip     re.sub(r"''|\"\"", '')
//   5 $IFS collapse                  re.sub(r'\$\{IFS\b[^}]*\}|\$IFS\b', ' ')
//
// Steps 1 and 5 are regexes (PCRE2); 2-4 are single-pass scans. NFKC and the home
// folds live elsewhere because they need tables / environment spellings.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PCRE2_CODE_UNIT_WIDTH 8
#define PCRE2_STATIC
#include "pcre2.h"

static pcre2_code *g_ansi;
static pcre2_code *g_ifs;
static pcre2_match_data *g_md;

static pcre2_code *compile(const char *pattern) {
  int errcode = 0;
  PCRE2_SIZE erroffset = 0;
  pcre2_code *code = pcre2_compile((PCRE2_SPTR)pattern, PCRE2_ZERO_TERMINATED,
                                   PCRE2_UTF | PCRE2_UCP | PCRE2_DOTALL, &errcode, &erroffset, NULL);
  if (!code) {
    PCRE2_UCHAR msg[256];
    pcre2_get_error_message(errcode, msg, sizeof(msg));
    fprintf(stderr, "pattern failed: %s\n", (char *)msg);
    exit(1);
  }
  return code;
}

// Replace every match of *code* in *in* with *rep* (a plain string).
static char *replace_all(pcre2_code *code, const char *in, const char *rep) {
  size_t inlen = strlen(in);
  size_t replen = strlen(rep);
  size_t cap = inlen + 32;
  char *out = (char *)malloc(cap);
  size_t used = 0;
  PCRE2_SIZE offset = 0;

  while (offset <= inlen) {
    int rc = pcre2_match(code, (PCRE2_SPTR)in, inlen, offset, 0, g_md, NULL);
    if (rc < 0) break;
    PCRE2_SIZE *ov = pcre2_get_ovector_pointer(g_md);
    size_t start = ov[0], end = ov[1];
    size_t need = used + (start - offset) + replen + 8;
    if (need > cap) {
      cap = need * 2;
      out = (char *)realloc(out, cap);
    }
    memcpy(out + used, in + offset, start - offset);
    used += start - offset;
    memcpy(out + used, rep, replen);
    used += replen;
    offset = (end == start) ? end + 1 : end;
    if (end == start && end >= inlen) break;
  }
  size_t tail = inlen > offset ? inlen - offset : 0;
  if (used + tail + 1 > cap) {
    cap = used + tail + 1;
    out = (char *)realloc(out, cap);
  }
  memcpy(out + used, in + offset, tail);
  used += tail;
  out[used] = 0;
  return out;
}

// re.sub(r'\\\r?\n', '')
static char *collapse_continuations(const char *in) {
  size_t n = strlen(in);
  char *out = (char *)malloc(n + 1);
  size_t w = 0;
  for (size_t i = 0; i < n; ++i) {
    if (in[i] == '\\') {
      if (i + 1 < n && in[i + 1] == '\n') { i += 1; continue; }
      if (i + 2 < n && in[i + 1] == '\r' && in[i + 2] == '\n') { i += 2; continue; }
    }
    out[w++] = in[i];
  }
  out[w] = 0;
  return out;
}

// re.sub(r'\\([^\n])', r'\1')
static char *strip_backslash_escapes(const char *in) {
  size_t n = strlen(in);
  char *out = (char *)malloc(n + 1);
  size_t w = 0;
  for (size_t i = 0; i < n; ++i) {
    if (in[i] == '\\' && i + 1 < n && in[i + 1] != '\n') {
      out[w++] = in[++i];
      continue;
    }
    out[w++] = in[i];
  }
  out[w] = 0;
  return out;
}

// re.sub(r"''|\"\"", '')
static char *strip_empty_quotes(const char *in) {
  size_t n = strlen(in);
  char *out = (char *)malloc(n + 1);
  size_t w = 0;
  for (size_t i = 0; i < n; ++i) {
    if (i + 1 < n && (in[i] == '\'' || in[i] == '"') && in[i + 1] == in[i]) { i += 1; continue; }
    out[w++] = in[i];
  }
  out[w] = 0;
  return out;
}

static char *normalize_tail(const char *in) {
  char *a = replace_all(g_ansi, in, "");
  char *b = collapse_continuations(a);
  free(a);
  char *c = strip_backslash_escapes(b);
  free(b);
  char *d = strip_empty_quotes(c);
  free(c);
  char *e = replace_all(g_ifs, d, " ");
  free(d);
  return e;
}

int main(int argc, char **argv) {
  if (argc < 3) {
    fprintf(stderr, "usage: normalize_tail <ansi-regex> <ifs-regex> CORPUS\n");
    return 2;
  }
  g_ansi = compile(argv[1]);
  g_ifs = compile(argv[2]);
  g_md = pcre2_match_data_create_from_pattern(g_ansi, NULL);

  FILE *f = fopen(argv[3], "rb");
  if (!f) {
    fprintf(stderr, "cannot open %s\n", argv[3]);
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
      char *tmp = (char *)malloc(len + 1);
      memcpy(tmp, line, len);
      tmp[len] = 0;
      char *out = normalize_tail(tmp);
      printf("%s\n", out);
      free(out);
      free(tmp);
    }
    if (!nl) break;
    line = nl + 1;
  }
  free(blob);
  return 0;
}
