// CLI: full normalization pipeline, one record per line:
//   hermes_spellings<TAB>user_spellings<TAB>command
// (each spellings field is '|'-joined; an empty field means "no spellings").
// Prints the normalized command, so Python can compare against
// _normalize_command_for_detection digests.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

char *hx_normalize(const char *command, const char *ansi_pattern, const char *ifs_pattern,
                   char **hermes_spellings, int n_hermes, const char *hermes_replacement,
                   char **user_spellings, int n_user, const char *user_replacement);

#define MAX_FIELD 8192
#define MAX_SPELL 48

static int split_field(char *field, char **out) {
  int n = 0;
  if (!field || !field[0]) return 0;
  for (char *tok = strtok(field, "|"); tok && n < MAX_SPELL; tok = strtok(NULL, "|")) out[n++] = tok;
  return n;
}

int main(int argc, char **argv) {
  if (argc < 3) {
    fprintf(stderr, "usage: hx_normalize <ansi-regex> <ifs-regex> INFILE\n");
    return 2;
  }
  const char *ansi = argv[1], *ifs = argv[2];
  FILE *f = fopen(argv[3], "rb");
  if (!f) {
    fprintf(stderr, "cannot open %s\n", argv[3]);
    return 1;
  }

  static char line[MAX_FIELD * 3];
  char *hs[MAX_SPELL], *us[MAX_SPELL];
  while (fgets(line, sizeof(line), f)) {
    size_t len = strlen(line);
    while (len > 0 && (line[len - 1] == '\n' || line[len - 1] == '\r')) line[--len] = 0;
    if (!len) continue;

    char *t1 = strchr(line, '\t');
    if (!t1) continue;
    *t1 = 0;
    char *t2 = strchr(t1 + 1, '\t');
    if (!t2) continue;
    *t2 = 0;

    int nh = split_field(line, hs);
    int nu = split_field(t1 + 1, us);
    char *out = hx_normalize(t2 + 1, ansi, ifs, hs, nh, "~/.hermes", us, nu, "~");
    printf("%s\n", out);
    free(out);
  }
  fclose(f);
  return 0;
}
