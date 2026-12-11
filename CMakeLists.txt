cmake_minimum_required(VERSION 3.20)
project(hermes_native LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Lean build: no exceptions, no RTTI. This tool only walks directories and
# counts bytes, so it has no reason to carry unwind tables.
if (MSVC)
  add_compile_options(/EHsc- /GR- /O2)
else()
  add_compile_options(-fno-exceptions -fno-rtti -O3 -Wall -Wextra)
  # MinGW needs a static runtime: the exe is spawned by Python from arbitrary
  # cwds and must not depend on libstdc++-6.dll being on PATH.
  add_link_options(-static -static-libgcc -static-libstdc++)
endif()

add_executable(hx
  src/main.cpp
  src/scan.cpp
)

target_include_directories(hx PRIVATE src)

# Pure-C twin of `hx scan`: Win32 directory enumeration carries the attributes,
# so there is no per-entry stat and no C++ runtime at all.
add_executable(hxc src/scan_c.c)
if (MSVC)
  target_compile_options(hxc PRIVATE /O2)
else()
  target_compile_options(hxc PRIVATE -O3 -Wall -Wextra -std=c11)
  target_link_options(hxc PRIVATE -static)
endif()

# Native twin of approval_parser_budget._scan_shell (P2): CLI used by the A/B harness.
add_executable(hxs src/shellscan_main.c src/shell_scan.c)
if (MSVC)
  target_compile_options(hxs PRIVATE /O2)
else()
  target_compile_options(hxs PRIVATE -O2 -Wall -Wextra -std=c11)
  target_link_options(hxs PRIVATE -static)
endif()

# Shared twin for in-process ctypes calls (P2 wiring); exported via --export-all-symbols.
add_library(hxsh SHARED src/shell_scan.c src/word_spans.c)
if (MSVC)
  target_compile_options(hxsh PRIVATE /O2)
else()
  target_compile_options(hxsh PRIVATE -O2 -Wall -Wextra -std=c11)
  target_link_options(hxsh PRIVATE -static -static-libgcc -Wl,--export-all-symbols)
endif()

# P4.0: compile the generated rule table with PCRE2 and diff verdicts vs Python re.
set(PCRE2_DIR ${CMAKE_SOURCE_DIR}/third_party/pcre2-build)
add_executable(hxrules src/rules_check.c)
target_include_directories(hxrules PRIVATE ${PCRE2_DIR} ${CMAKE_SOURCE_DIR}/native)
target_link_libraries(hxrules PRIVATE ${PCRE2_DIR}/libpcre2-8.a)
if (NOT MSVC)
  target_compile_options(hxrules PRIVATE -O2 -Wall -Wextra -Wno-unused-parameter)
  target_link_options(hxrules PRIVATE -static -static-libgcc)
endif()

# P4.1 spike: NFKC equivalence (utf8proc vs Python unicodedata).
add_executable(nfkc_check src/nfkc_check.c third_party/utf8proc-2.9.0/utf8proc.c)
target_include_directories(nfkc_check PRIVATE third_party/utf8proc-2.9.0)
target_compile_definitions(nfkc_check PRIVATE UTF8PROC_STATIC)
if (NOT MSVC)
  target_compile_options(nfkc_check PRIVATE -O2 -Wno-unused-parameter)
  target_link_options(nfkc_check PRIVATE -static -static-libgcc)
endif()

# P4.1: regex-only tail of the normalization pipeline (ANSI strip, continuations,
# escape strip, empty-quote strip, \$IFS collapse), PCRE2-backed.
add_executable(normalize_tail src/normalize_tail.c)
target_include_directories(normalize_tail PRIVATE ${PCRE2_DIR})
target_link_libraries(normalize_tail PRIVATE ${PCRE2_DIR}/libpcre2-8.a)
if (NOT MSVC)
  target_compile_options(normalize_tail PRIVATE -O2 -Wall -Wextra -Wno-unused-parameter)
  target_link_options(normalize_tail PRIVATE -static -static-libgcc)
endif()

# P4.1: $'...' expansion (ANSI-C quoting) in C.
add_executable(expand_ansi_c src/expand_ansi_c_main.c src/expand_ansi_c.c)
target_include_directories(expand_ansi_c PRIVATE src)
if (NOT MSVC)
  target_compile_options(expand_ansi_c PRIVATE -O2 -Wall -Wextra -Wno-unused-parameter)
  target_link_options(expand_ansi_c PRIVATE -static -static-libgcc)
endif()

# P4.1: home-prefix folding (spellings supplied by Python).
add_executable(fold_home src/fold_home_main.c src/fold_home.c)
target_include_directories(fold_home PRIVATE src)
if (NOT MSVC)
  target_compile_options(fold_home PRIVATE -O2 -Wall -Wextra -Wno-unused-parameter)
  target_link_options(fold_home PRIVATE -static -static-libgcc)
endif()

# P4.1: full normalization pipeline (assembly of the eight verified steps).
add_executable(hx_normalize src/normalize_main.c src/normalize.c src/normalize_tail.c
  src/expand_ansi_c.c src/fold_home.c third_party/utf8proc-2.9.0/utf8proc.c)
target_include_directories(hx_normalize PRIVATE src ${PCRE2_DIR} third_party/utf8proc-2.9.0)
target_compile_definitions(hx_normalize PRIVATE UTF8PROC_STATIC HX_NO_TAIL_MAIN)
target_link_libraries(hx_normalize PRIVATE ${PCRE2_DIR}/libpcre2-8.a)
if (NOT MSVC)
  target_compile_options(hx_normalize PRIVATE -O2 -Wno-unused-parameter)
  target_link_options(hx_normalize PRIVATE -static -static-libgcc)
endif()

# P4: _lower_preserving_flags (tokens lowercased except dash-prefixed flags).
add_executable(lower_flags src/lower_main.c src/lower.c third_party/utf8proc-2.9.0/utf8proc.c)
target_include_directories(lower_flags PRIVATE src third_party/utf8proc-2.9.0)
target_compile_definitions(lower_flags PRIVATE UTF8PROC_STATIC)
if (NOT MSVC)
  target_compile_options(lower_flags PRIVATE -O2 -Wno-unused-parameter)
  target_link_options(lower_flags PRIVATE -static -static-libgcc)
endif()

# P4: _mask_quoted_newlines
add_executable(mask_qnl src/mask_quoted_newlines_main.c src/mask_quoted_newlines.c src/shell_scan.c)
target_include_directories(mask_qnl PRIVATE src)
if (NOT MSVC)
  target_compile_options(mask_qnl PRIVATE -O2 -Wno-unused-parameter)
  target_link_options(mask_qnl PRIVATE -static -static-libgcc)
endif()

# P4: _dequoted_escape exhaustive check
add_executable(dequote_check src/dequote_main.c src/dequote.c)
target_include_directories(dequote_check PRIVATE src)
if (NOT MSVC)
  target_compile_options(dequote_check PRIVATE -O2 -Wno-unused-parameter)
  target_link_options(dequote_check PRIVATE -static -static-libgcc)
endif()
