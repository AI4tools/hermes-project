// hx — the first C++ module of the Hermes native series.
//
//   hx scan  --root <dir> [--json]     file/LOC counts per extension
//   hx bench --root <dir> [--rounds N] timing for the same walk
//
// Deliberately tiny: one pure operation, byte-comparable against the Python
// reference so the toolchain (compile -> call -> verify) is proven before any
// semantics-heavy module (approval matching, transcript serialisation) moves.
#include "scan.h"

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace {

void print_json(const hx::ScanResult& r) {
  std::printf("{\"total_files\":%lld,\"total_loc\":%lld,\"skipped_dirs\":%lld,\"errors\":%lld,\"by_lang\":{",
              static_cast<long long>(r.total_files), static_cast<long long>(r.total_loc),
              static_cast<long long>(r.skipped_dirs), static_cast<long long>(r.errors));

  // Stable order: the reference script sorts by LOC desc then name.
  std::vector<std::pair<std::string, hx::LangStat>> rows(r.by_lang.begin(), r.by_lang.end());
  std::sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) {
    if (a.second.loc != b.second.loc) return a.second.loc > b.second.loc;
    return a.first < b.first;
  });

  bool first = true;
  for (const auto& [lang, st] : rows) {
    std::printf("%s\"%s\":{\"files\":%lld,\"loc\":%lld}", first ? "" : ",", lang.c_str(),
                static_cast<long long>(st.files), static_cast<long long>(st.loc));
    first = false;
  }
  std::printf("}}\n");
}

void print_text(const std::string& root, const hx::ScanResult& r) {
  std::printf("root %s\n", root.c_str());
  std::printf("%-6s %8s %10s\n", "lang", "files", "loc");
  std::vector<std::pair<std::string, hx::LangStat>> rows(r.by_lang.begin(), r.by_lang.end());
  std::sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) {
    if (a.second.loc != b.second.loc) return a.second.loc > b.second.loc;
    return a.first < b.first;
  });
  for (const auto& [lang, st] : rows) {
    std::printf("%-6s %8lld %10lld\n", lang.c_str(), static_cast<long long>(st.files),
                static_cast<long long>(st.loc));
  }
  std::printf("%-6s %8lld %10lld\n", "total", static_cast<long long>(r.total_files),
              static_cast<long long>(r.total_loc));
}

int usage() {
  std::fprintf(stderr, "usage:\n  hx scan  --root <dir> [--json]\n  hx bench --root <dir> [--rounds N]\n");
  return 2;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) return usage();

  const std::string cmd = argv[1];
  std::string root;
  bool json = false;
  int rounds = 5;

  for (int i = 2; i < argc; ++i) {
    const std::string a = argv[i];
    if (a == "--root" && i + 1 < argc) {
      root = argv[++i];
    } else if (a == "--json") {
      json = true;
    } else if (a == "--rounds" && i + 1 < argc) {
      rounds = std::atoi(argv[++i]);
    } else {
      std::fprintf(stderr, "unknown arg: %s\n", a.c_str());
      return usage();
    }
  }

  if (root.empty()) return usage();

  hx::ScanRules rules;

  if (cmd == "scan") {
    hx::ScanResult result;
    if (!hx::scan_directory(root, rules, result)) {
      std::fprintf(stderr, "cannot read root: %s\n", root.c_str());
      return 1;
    }
    if (json) {
      print_json(result);
    } else {
      print_text(root, result);
    }
    return 0;
  }

  if (cmd == "bench") {
    double best = 1e9;
    hx::ScanResult last;
    for (int i = 0; i < rounds; ++i) {
      hx::ScanResult r;
      const auto t0 = std::chrono::steady_clock::now();
      hx::scan_directory(root, rules, r);
      const auto t1 = std::chrono::steady_clock::now();
      const double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
      if (ms < best) best = ms;
      last = r;
    }
    std::printf("rounds=%d best_ms=%.2f files=%lld loc=%lld\n", rounds, best,
                static_cast<long long>(last.total_files), static_cast<long long>(last.total_loc));
    return 0;
  }

  return usage();
}
