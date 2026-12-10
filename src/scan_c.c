// Pure C implementation of `hx scan` (same output contract as src/main.cpp).
//
// Why C here: the C++ version spent most of its time in std::filesystem's
// per-entry stat. Win32 FindFirstFileW/FindNextFileW return the attributes with
// the directory entry itself, so this walk does zero extra syscalls per file,
// and the newline count is a plain memchr loop over a fixed buffer.
//
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

#include <stdint.h>
#include <stdio.h>
#include <wchar.h>
#include <stdlib.h>
#include <string.h>

#define MAX_LANGS 32
#define SKIP_MAX 64

typedef struct {
  int64_t files;
  int64_t loc;
} LangStat;

typedef struct {
  char lang[8];
  LangStat st;
} LangRow;

typedef struct {
  FILE *out;
  int dump;
} Ctx;

static LangRow g_rows[MAX_LANGS];
static int g_row_count = 0;
static int64_t g_total_files = 0, g_total_loc = 0, g_skipped = 0, g_errors = 0;

static const char *k_skip_dirs[SKIP_MAX] = {
    "node_modules", ".git", "dist", "build", "__pycache__", ".venv", "venv", "Library",
    "Temp", "release", "release-ai4tools", "release-ai4tools-0110", "release-ai4tools-0113",
    "release-ai4tools-0114", "release-ai4tools-019", "obj", "bin"};
static int k_skip_count = 16;

static const struct {
  const char *ext;
  const char *lang;
} k_exts[] = {
    {".py", "py"},   {".ts", "ts"},   {".tsx", "tsx"}, {".js", "js"},   {".cjs", "js"},
    {".mjs", "js"},  {".cpp", "cpp"}, {".cc", "cpp"},  {".c", "c"},     {".h", "h"},
    {".hpp", "h"},   {".rs", "rs"},   {".cs", "cs"},   {".go", "go"},   {".sh", "sh"},
    {".ps1", "ps1"}};

static int is_skipped_dir(const char *name) {
  if (!name || !name[0]) return 0;
  if (name[0] == '.') return 1;  // hidden, unless it is "." / ".."
  if (!strcmp(name, ".") || !strcmp(name, "..")) return 0;
  for (int i = 0; i < k_skip_count; ++i) {
    if (!strcmp(name, k_skip_dirs[i])) return 1;
  }
  return 0;
}

// Lowercased extension (including the dot) into buf; returns 0 when none.
static int ext_of(const char *name, char *buf, size_t cap) {
  const char *dot = strrchr(name, '.');
  if (!dot || dot == name || !dot[1]) return 0;
  size_t len = strlen(dot);
  if (len + 1 > cap) return 0;
  for (size_t i = 0; i < len; ++i) {
    char c = dot[i];
    if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
    buf[i] = c;
  }
  buf[len] = '\0';
  return (int)len;
}

static const char *lang_for(const char *ext) {
  for (size_t i = 0; i < sizeof(k_exts) / sizeof(k_exts[0]); ++i) {
    if (!strcmp(ext, k_exts[i].ext)) return k_exts[i].lang;
  }
  return NULL;
}

// Counts newlines with memchr; a final line without '\n' also counts.
static int64_t count_lines(const char *path) {
  FILE *f = fopen(path, "rb");
  if (!f) return -1;
  enum { BUF = 262144 };
  static char buf[BUF];
  int64_t n = 0;
  int saw_any = 0;
  int last_nl = 1;

  while (1) {
    size_t got = fread(buf, 1, BUF, f);
    if (got == 0) break;
    saw_any = 1;
    char *p = buf;
    char *end = buf + got;
    while (p < end) {
      char *hit = (char *)memchr(p, '\n', (size_t)(end - p));
      if (!hit) break;
      ++n;
      p = hit + 1;
    }
    last_nl = end[-1] == '\n';
  }
  fclose(f);
  if (!saw_any) return 0;
  return last_nl ? n : n + 1;
}

static LangRow *row_for(const char *lang) {
  for (int i = 0; i < g_row_count; ++i) {
    if (!strcmp(g_rows[i].lang, lang)) return &g_rows[i];
  }
  if (g_row_count >= MAX_LANGS) return NULL;
  LangRow *r = &g_rows[g_row_count++];
  snprintf(r->lang, sizeof(r->lang), "%s", lang);
  r->st.files = 0;
  r->st.loc = 0;
  return r;
}

// UTF-16 -> UTF-8 into caller buffer (assumed large enough for a directory entry).
static void wide_to_utf8(const wchar_t *w, char *out, size_t cap) {
  WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)cap, NULL, NULL);
}

static void walk(const wchar_t *dir, int depth) {
  if (depth > 64) return;

  wchar_t pattern[MAX_PATH * 2];
  const size_t dlen = wcslen(dir);
  // dir + "\*"
  if (dlen + 3 >= MAX_PATH * 2) {
    ++g_errors;
    return;
  }
  memcpy(pattern, dir, dlen * sizeof(wchar_t));
  pattern[dlen] = L'\\';
  pattern[dlen + 1] = L'*';
  pattern[dlen + 2] = 0;

  WIN32_FIND_DATAW fd;
  HANDLE h = FindFirstFileW(pattern, &fd);
  if (h == INVALID_HANDLE_VALUE) {
    ++g_errors;
    return;
  }

  do {
    if (!wcscmp(fd.cFileName, L".") || !wcscmp(fd.cFileName, L"..")) continue;

    char name[512];
    wide_to_utf8(fd.cFileName, name, sizeof(name));

    if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
      if (is_skipped_dir(name)) {
        ++g_skipped;
        continue;
      }
      wchar_t child[MAX_PATH * 2];
      const size_t nlen = wcslen(fd.cFileName);
      if (dlen + 1 + nlen + 1 >= MAX_PATH * 2) {
        ++g_errors;
        continue;
      }
      memcpy(child, dir, dlen * sizeof(wchar_t));
      child[dlen] = L'\\';
      memcpy(child + dlen + 1, fd.cFileName, (nlen + 1) * sizeof(wchar_t));
      walk(child, depth + 1);
      continue;
    }

    char ext[16];
    if (!ext_of(name, ext, sizeof(ext))) continue;
    const char *lang = lang_for(ext);
    if (!lang) continue;

    // Full path for fopen: same buffer shape as the pattern, minus the '*'.
    char path_utf8[MAX_PATH * 2];
    wide_to_utf8(pattern, path_utf8, sizeof(path_utf8));
    const size_t plen = strlen(path_utf8);
    if (plen >= 1) path_utf8[plen - 1] = '\0';  // drop the '*'
    if (strlen(path_utf8) + strlen(name) + 1 >= sizeof(path_utf8)) {
      ++g_errors;
      continue;
    }
    strcat(path_utf8, name);

    int64_t lines = count_lines(path_utf8);
    if (lines < 0) {
      ++g_errors;
      continue;
    }

    LangRow *r = row_for(lang);
    if (!r) {
      ++g_errors;
      continue;
    }
    r->st.files += 1;
    r->st.loc += lines;
    g_total_files += 1;
    g_total_loc += lines;
  } while (FindNextFileW(h, &fd));

  FindClose(h);
}

static int cmp_rows(const void *a, const void *b) {
  const LangRow *x = (const LangRow *)a, *y = (const LangRow *)b;
  if (x->st.loc != y->st.loc) return (x->st.loc < y->st.loc) ? 1 : -1;
  return strcmp(x->lang, y->lang);
}

int main(int argc, char **argv) {
  const char *root = NULL;
  int json = 0;

  for (int i = 1; i < argc; ++i) {
    if (!strcmp(argv[i], "--root") && i + 1 < argc) {
      root = argv[++i];
    } else if (!strcmp(argv[i], "--json")) {
      json = 1;
    } else if (!strcmp(argv[i], "scan")) {
      // accept the same "hx scan" shape so the harness can call both binaries
    } else {
      fprintf(stderr, "unknown arg: %s\n", argv[i]);
      return 2;
    }
  }
  if (!root) {
    fprintf(stderr, "usage: hxc scan --root <dir> [--json]\n");
    return 2;
  }

  wchar_t wroot[MAX_PATH * 2];
  if (!MultiByteToWideChar(CP_UTF8, 0, root, -1, wroot, (int)(sizeof(wroot) / sizeof(wchar_t)))) {
    fprintf(stderr, "bad root path\n");
    return 1;
  }

  DWORD t0 = GetTickCount();
  walk(wroot, 0);
  DWORD elapsed = GetTickCount() - t0;

  qsort(g_rows, (size_t)g_row_count, sizeof(LangRow), cmp_rows);

  if (json) {
    printf("{\"total_files\":%lld,\"total_loc\":%lld,\"skipped_dirs\":%lld,\"errors\":%lld,\"by_lang\":{",
           (long long)g_total_files, (long long)g_total_loc, (long long)g_skipped, (long long)g_errors);
    for (int i = 0; i < g_row_count; ++i) {
      printf("%s\"%s\":{\"files\":%lld,\"loc\":%lld}", i ? "," : "", g_rows[i].lang,
             (long long)g_rows[i].st.files, (long long)g_rows[i].st.loc);
    }
    printf("}}\n");
    fprintf(stderr, "elapsed_ms=%lu\n", (unsigned long)elapsed);
  } else {
    printf("%-6s %8s %10s\n", "lang", "files", "loc");
    for (int i = 0; i < g_row_count; ++i) {
      printf("%-6s %8lld %10lld\n", g_rows[i].lang, (long long)g_rows[i].st.files,
             (long long)g_rows[i].st.loc);
    }
    printf("%-6s %8lld %10lld\n", "total", (long long)g_total_files, (long long)g_total_loc);
  }

  return 0;
}
