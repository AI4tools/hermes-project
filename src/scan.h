// Directory scan: file count and line count per extension, matching the
// reference implementation in hermes-agent (scripts/scan_stats.py) byte for
// byte. First native module of the C++ series: pure traversal, no allocation
// graph, no threads.
#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace hx {

struct ScanRules {
  // Directory names skipped entirely (matched against the basename).
  std::unordered_set<std::string> skip_dirs = {
      "node_modules", ".git", "dist", "build", "__pycache__", ".venv", "venv", "Library",
      "Temp", "release", "release-ai4tools", "release-ai4tools-0110",
      "release-ai4tools-0113", "release-ai4tools-0114", "release-ai4tools-019",
      "release-ai4tools-0110", "obj", "bin"};
  // Extension -> language label. Unknown extensions are ignored.
  std::unordered_map<std::string, std::string> ext_lang = {
      {".py", "py"},      {".ts", "ts"},   {".tsx", "tsx"}, {".js", "js"},   {".cjs", "js"},
      {".mjs", "js"},     {".cpp", "cpp"}, {".cc", "cpp"},  {".c", "c"},     {".h", "h"},
      {".hpp", "h"},      {".rs", "rs"},   {".cs", "cs"},   {".go", "go"},   {".sh", "sh"},
      {".ps1", "ps1"}};
  // Skip hidden directories (leading dot) unless explicitly listed above.
  bool skip_hidden_dirs = true;
};

struct LangStat {
  int64_t files = 0;
  int64_t loc = 0;
};

struct ScanResult {
  std::unordered_map<std::string, LangStat> by_lang;
  int64_t total_files = 0;
  int64_t total_loc = 0;
  int64_t skipped_dirs = 0;
  int64_t errors = 0;
};

// Walks ``root`` and fills ``out``. Returns false only when the root itself is
// unreadable; per-entry failures are counted, never fatal.
bool scan_directory(std::string_view root, const ScanRules& rules, ScanResult& out);

// Counts newlines in ``path`` (a final line without '\n' still counts).
// Returns false when the file cannot be opened.
bool count_lines(std::string_view path, int64_t& lines);

}  // namespace hx
