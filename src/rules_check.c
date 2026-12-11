// P4.0 gate: compile every generated approval rule with PCRE2 and (optionally)
// report which rules fire on a corpus, so the verdicts can be diffed against
// Python's `re` one rule at a time.
//
//   hxrules --compile                 -> per-rule compile status, exit 1 on any failure
//   hxrules --corpus FILE --json      -> one line per command: "idx:matching_rule_ids"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PCRE2_CODE_UNIT_WIDTH 8
#define PCRE2_STATIC  // link against libpcre2-8.a, not the DLL import library
#include "pcre2.h"

#include "rules.inc"

// Python: re.IGNORECASE | re.DOTALL, on str (code points).
#define HX_PCRE2_OPTIONS (PCRE2_UTF | PCRE2_UCP | PCRE2_CASELESS | PCRE2_DOTALL)

static pcre2_code *g_codes[HX_RULE_COUNT];
static pcre2_match_data *g_match;

static int compile_all(int verbose) {
  int failed = 0;
  for (int k = 0; k < HX_RULE_COUNT; ++k) {
    int errcode = 0;
    PCRE2_SIZE erroffset = 0;
    pcre2_code *code = pcre2_compile((PCRE2_SPTR)hx_rules[k].pattern, PCRE2_ZERO_TERMINATED,
                                     HX_PCRE2_OPTIONS, &errcode, &erroffset, NULL);
    if (!code) {
      if (verbose) {
        PCRE2_UCHAR msg[256];
        pcre2_get_error_message(errcode, msg, sizeof(msg));
        fprintf(stderr, "rule %d (%s) failed at %zu: %s\n", k, hx_rules[k].description,
                (size_t)erroffset, (char *)msg);
      }
      ++failed;
      continue;
    }
    pcre2_jit_compile(code, PCRE2_JIT_COMPLETE);
    g_codes[k] = code;
  }
  if (verbose) printf("compiled %d/%d rules\n", HX_RULE_COUNT - failed, HX_RULE_COUNT);
  return failed;
}

static int match_rule(int k, const unsigned char *text, size_t len) {
  int rc = pcre2_match(g_codes[k], (PCRE2_SPTR)text, len, 0, 0, g_match, NULL);
  return rc >= 0;
}

// Minimal UTF-8 validity guard: PCRE2 in UTF mode rejects invalid sequences.
static int utf8_valid(const unsigned char *s, size_t n) {
  size_t i = 0;
  while (i < n) {
    unsigned char b = s[i];
    int extra = (b < 0x80) ? 0 : ((b & 0xE0) == 0xC0 ? 1 : ((b & 0xF0) == 0xE0 ? 2 : ((b & 0xF8) == 0xF0 ? 3 : -1)));
    if (extra < 0 || i + (size_t)extra >= n) return 0;
    for (int k = 1; k <= extra; ++k)
      if ((s[i + (size_t)k] & 0xC0) != 0x80) return 0;
    i += (size_t)extra + 1;
  }
  return 1;
}

int main(int argc, char **argv) {
  const char *corpus = NULL;
  int json = 0, compile_only = 0;

  for (int k = 1; k < argc; ++k) {
    if (!strcmp(argv[k], "--compile")) compile_only = 1;
    else if (!strcmp(argv[k], "--json")) json = 1;
    else if (!strcmp(argv[k], "--corpus") && k + 1 < argc) corpus = argv[++k];
    else {
      fprintf(stderr, "unknown arg: %s\n", argv[k]);
      return 2;
    }
  }

  int failed = compile_all(1);
  if (failed) {
    printf("COMPILE FAILED: %d rule(s)\n", failed);
    return 1;
  }
  if (compile_only) return 0;
  if (!corpus) {
    fprintf(stderr, "usage: hxrules [--compile] [--corpus FILE] [--json]\n");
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

  g_match = pcre2_match_data_create_from_pattern(g_codes[0], NULL);

  char *line = (char *)blob;
  int index = 0;
  while (line && *line) {
    char *nl = strchr(line, '\n');
    size_t len = nl ? (size_t)(nl - line) : strlen(line);
    while (len > 0 && line[len - 1] == '\r') --len;

    if (len > 0) {
      if (!utf8_valid((const unsigned char *)line, len))
        printf("%d:invalid-utf8\n", index);
      else {
        printf("%d:", index);
        int first = 1;
        for (int k = 0; k < HX_RULE_COUNT; ++k) {
          if (match_rule(k, (const unsigned char *)line, len)) {
            printf("%s%d", first ? "" : ",", k);
            first = 0;
          }
        }
        printf("\n");
      }
      ++index;
    }

    if (!nl) break;
    line = nl + 1;
  }

  pcre2_match_data_free(g_match);
  for (int k = 0; k < HX_RULE_COUNT; ++k)
    if (g_codes[k]) pcre2_code_free(g_codes[k]);
  free(blob);
  (void)json;
  return 0;
}
