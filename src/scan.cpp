#include "scan.h"

#include <filesystem>
#include <cstring>
#include <fstream>
#include <string>
#include <algorithm>
#include <vector>

namespace fs = std::filesystem;

namespace hx {
namespace {

// Returns a view over the filename's suffix (including the dot), lowercased
// into a caller-provided scratch buffer. No allocation: 19k files per scan.
std::string_view extension_of(std::string_view filename, char* scratch, std::size_t cap) {
  const std::size_t dot = filename.rfind('.');
  if (dot == std::string_view::npos || dot == 0 || dot + 1 >= filename.size()) return {};
  const std::size_t len = filename.size() - dot;
  if (len + 1 > cap) return {};
  for (std::size_t i = 0; i < len; ++i) {
    char c = filename[dot + i];
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    scratch[i] = c;
  }
  return std::string_view(scratch, len);
}

bool should_skip_dir(const std::string& name, const ScanRules& rules) {
  if (rules.skip_dirs.count(name)) {
    return true;
  }
  return rules.skip_hidden_dirs && !name.empty() && name[0] == '.';
}

}  // namespace

bool count_lines(std::string_view path, int64_t& lines) {
  std::ifstream in(std::string(path), std::ios::binary);
  if (!in) {
    return false;
  }
  // 256 KB window; files here are source, so this stays in cache.
  constexpr std::size_t kBuf = 256 * 1024;
  static thread_local std::vector<char> buf;
  buf.resize(kBuf);

  int64_t n = 0;
  bool sawAny = false;
  bool lastWasNewline = true;

  while (in) {
    in.read(buf.data(), static_cast<std::streamsize>(kBuf));
    const std::streamsize got = in.gcount();
    if (got <= 0) break;
    sawAny = true;
    const char* b = buf.data();
    for (std::streamsize i = 0; i < got; ++i) {
      if (b[i] == '\n') ++n;
    }
    lastWasNewline = b[got - 1] == '\n';
  }

  if (sawAny && !lastWasNewline) ++n;  // final line without a trailing newline
  lines = n;
  return true;
}

bool scan_directory(std::string_view root_arg, const ScanRules& rules, ScanResult& out) {
  std::error_code ec;
  fs::path root_path{std::string(root_arg)};  // braces: avoid the most-vexing-parse
  if (!fs::is_directory(root_path, ec)) {
    return false;
  }

  std::vector<fs::path> stack;
  stack.push_back(root_path);

  while (!stack.empty()) {
    fs::path dir = stack.back();
    stack.pop_back();

    fs::directory_iterator it(dir, fs::directory_options::skip_permission_denied, ec);
    if (ec) {
      ++out.errors;
      ec.clear();
      continue;
    }

    for (const fs::directory_entry& entry : it) {
      std::error_code entry_ec;
      const bool is_dir = entry.is_directory(entry_ec);
      if (entry_ec) {
        ++out.errors;
        continue;
      }

      const std::string name = entry.path().filename().string();

      if (is_dir) {
        if (should_skip_dir(name, rules)) {
          ++out.skipped_dirs;
          continue;
        }
        stack.push_back(entry.path());
        continue;
      }

      char ext_buf[16];
      const std::string_view ext = extension_of(name, ext_buf, sizeof(ext_buf));
      if (ext.empty()) continue;
      auto lang_it = rules.ext_lang.find(std::string(ext));
      if (lang_it == rules.ext_lang.end()) {
        continue;  // binary or unlisted: ignored, like the Python reference
      }

      int64_t lines = 0;
      if (!count_lines(entry.path().string(), lines)) {
        ++out.errors;
        continue;
      }

      LangStat& lane = out.by_lang[lang_it->second];
      lane.files += 1;
      lane.loc += lines;
      out.total_files += 1;
      out.total_loc += lines;
    }
  }

  return true;
}

}  // namespace hx
