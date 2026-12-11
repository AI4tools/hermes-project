# P4：审批检测器整体重写到 C —— 计划（周级）

日期：2026-12-07 · 决定来源：三层"换扫描"实测均无收益后，改为整条命令一次调用给出结论

## 一、规模盘点（实测，不是估计）

```
规则总数 157（hardline 19 + dangerous 138）
模式总长 43,586 字符，平均 278 字符/条
特性分布：非捕获组 116 · lookahead 70 · 占有量词 58 · lookbehind 20 · 反向引用 0
编译 flags：re.IGNORECASE | re.DOTALL
```

三种前序实测（都做过、都有数字）：
- 换 `_scan_shell`：1.44× 慢（惰性 vs 整串物化）；
- 换 word spans：语料慢 4.5%，长输入持平；
- realpath LRU：**1,411 → 734 µs/命令（−48%）** ← 唯一真实收益。

结论：收益只能在"消掉每命令 ~60 次 Python 级调用"这一层拿到，所以必须一次调用给出结论。

## 二、架构（单入口）

```c
// 一次调用，返回 verdict；Python 只做 I/O 与展示
typedef struct {
  int flagged;            // 0/1
  int rule_id;            // 命中规则序号（-1 未命中）
  int match_start, match_end;
} hx_verdict;

int hx_detect(const uint32_t *cp, int n, hx_verdict *out);
```

内部分五层，全部在 C 内：

| 层 | 现状位置 | 处理 |
|---|---|---|
| 1 规范化 | `approval_ansi_c.expand_ansi_c_quotes`、不可见字符/双向控制符清洗、home 折叠 | 移植（已有 realpath 缓存经验：路径只解析一次） |
| 2 变体生成 | `_command_detection_variants` / `hardline_detection_variants` | 移植（当前 1,088 次/367 命令） |
| 3 分词/命令位置 | `_iter_shell_command_starts` / `_read_shell_word` | **已完成**（`hx_command_starts` / `hx_read_word`，golden diffs=0） |
| 4 规则匹配 | `HARDLINE_PATTERNS` / `DANGEROUS_PATTERNS` 157 条 | **嵌 PCRE2**（见 §3） |
| 5 预算 | `approval_parser_budget` | 已有 `budget` 参数化实现，扩展为跨层统一计量 |

## 三、正则引擎的抉择：嵌 PCRE2（不是重写引擎）

理由（基于上面的特性盘点）：

- 占有量词 58 条、lookbehind 20 条、lookahead 70 条 —— 自写引擎等于重造 Python `re` 的语义，风险与工期都不可控；
- PCRE2 原生支持全部这些构造，且支持 UTF 模式（配合码点输入）；反向引用为 0，进一步降低风险；
- 迁移面收窄为：`re.IGNORECASE|re.DOTALL` → `PCRE2_CASELESS|PCRE2_DOTALL`，`*+`/`++`/`?+` 语义在 PCRE2 中一致。

规则表**构建期生成** `rules.inc`（`tools/gen_pcre_rules.py` 从 Python 源导出 pattern/description/是否 quote-masked），禁止手抄；CI 里 `--check` 比对防漂移。

## 四、阶段与验收（每阶段都必须过闸门）

| 阶段 | 内容 | 产出 | 验收 | 估时 |
|---|---|---|---|---|
| **P4.0** | 规则导出 + PCRE2 编译全部 157 条 | `rules.inc`（43.6 KB）+ 编译报告 | 157/157 编译通过；Python `re` 与 PCRE2 在同一语料上判定一致 | 1 天 |
| **P4.1** | 规范化层移植（ANSI-C、不可见字符、home 折叠） | `normalize.c` | 对拍：367 命令 + 500 变异，规范化输出逐字节一致 | 1.5 天 |
| **P4.2** | 变体生成移植 | `variants.c` | 变体列表逐项一致（顺序敏感） | 1.5 天 |
| **P4.3** | 主循环拼装 + 单入口 | `hx_detect` | 语料 verdict 全一致 | 1 天 |
| **P4.4** | 全量回归 | — | `tests/tools/test_approval*.py` **1842 passed / 12 skipped**；4 条时间上界 < 2 s；367 命令 < 300 µs | 2 天 |
| **P4.5** | 接线与回退 | `HERMES_APPROVAL_ENGINE=c|py` | 灰度：同一二进制两条路径可切；默认 py | 1 天 |

**合计 8 天**（不含意外），与计划里的"周级"一致。

## 五、风险与止损

| 风险 | 判据 | 止损 |
|---|---|---|
| PCRE2 与 Python `re` 语义差（Unicode 大小写折叠、`\b` 边界） | P4.0 对拍出现差异且 1 天未收敛 | 退回 py 引擎，P4 停在这一步 |
| 规范化层移植漏掉边角（不可见字符、MSYS 盘符拼写） | P4.1 逐字节对拍 > 3 条差异 | 同上，保留既有 Python 规范化 |
| 回归长时间挂起（对抗输入） | 任一条时间上界测试 > 5 s | 回滚到 py；预算计量已是已知难点 |
| 工期超 10 天 | — | 按计划止损，只保留 realpath 优化成果 |

## 六、立即可验证的第一步（P4.0）

```bash
# 导出 157 条规则并检查 PCRE2 能否全部编译
python tools/gen_pcre_rules.py --write        # 生成 rules.inc
python tools/gen_pcre_rules.py --check        # 与 Python 源比对，防漂移
```

规则条目的字段：`{id, pattern, description, quote_masked, anchored}`。

## 七、P4.0 结果：已通过（157/157 编译 + 0 差异判定）

```
PCRE2 10.44 源码静态编译 → libpcre2-8.a 817,058 B（third_party/pcre2-build）
hxrules --compile           → compiled 157/157 rules
hxrules --corpus + ab_rules → commands=367 rules=157 disagreeing_cells=0 rules_with_diffs=0
```

两处必须做的方言映射（已固化在 `tools/gen_pcre_rules.py`，构建期生成）：

| Python `re` | PCRE2 | 原因 |
|---|---|---|
| `\uXXXX` | `\x{XXXX}` | PCRE2 不支持 `\u` 转义（2 条规则因此编译失败） |
| `\UXXXXXXXX` | `\x{XXXXXXXX}` | 同上 |
| `\N{NAME}` | `\x{CODEPOINT}`（生成期用 `unicodedata.lookup`） | PCRE2 不认 `\N{name}` |

编译 flag：`re.IGNORECASE|re.DOTALL` → `PCRE2_CASELESS|PCRE2_DOTALL|PCRE2_UTF|PCRE2_UCP`。
另：必须定义 `PCRE2_STATIC`，否则 MinGW 走 dllimport 语义、链接报 `__imp_pcre2_*` 未定义。

**结论：规则层不再是风险项**，剩下 P4.1/P4.2/P4.3 都是"移植 + 对拍"，不再有方言不确定性。

## 八、P4.1 前置：NFKC 用 utf8proc（已对拍验证）

`_normalize_command_for_detection` 里最难的子问题是 `unicodedata.normalize('NFKC', ...)`：
它不是逐码点映射（兼容分解 + 规范合成会跨字符组合），自己搭表要建分解表 + 组合表，约 1 天且有偏差风险。

**决定：用 utf8proc 2.9.0**（MIT，单文件实现 `utf8proc_NFKC`，自带数据表 2.3 MB）。

验证（374 个用例 = 367 语料 + 7 个定向探针：全角 `ｒｍ`、连字 `ﬁ`、组合重音 `a`+U+030A、`①②③`、`－ｒｆ`、`Ⅳ`、`㈱`）：

```
nfkc_check.exe（utf8proc）  vs  unicodedata.normalize("NFKC", x)
lines=374  diffs=0
```

工程细节（与 PCRE2 同一类坑）：必须定义 `UTF8PROC_STATIC`，且只编 `utf8proc.c`
（`utf8proc_data.c` 由它 include，单独编译会缺 `utf8proc_uint16_t`）—— 单独编 data 文件还会让构建卡到超时。

至此 P4.1 的两个外部依赖（PCRE2 + utf8proc）都已验证等价，剩下的工作是把状态机（`expand_ansi_c_quotes`）、
ANSI 剥离正则、home 折叠、`$IFS` 归并按**原顺序**落到 C。

### 九、P4.1 收口记录

八步已拼成单入口 `hx_normalize`（`src/normalize.c`），对冻结基准
`tests/tools/fixtures/normalize_golden.json` 跑出 **367 用例 0 差异**。
分步证据：`expand_ansi_c` 382 例、ANSI/NUL/NFKC 374 例、尾部五步 375 例、home 折叠 23 例 + 22 例 golden。

含内嵌换行的 11 条定向变异不在行式 A/B 内（行式传输装不下换行），由进程内 golden 覆盖。

## 十、P4.2 规格：变体生成下沉（下一步）

**闸门已冻结**：`tests/tools/fixtures/variants_golden.json`（367 命令 × 3 组 flag：
`default` / `floors` / `eval_depth=1`，76 KB，sha256 覆盖有序变体序列）。

### 端口清单（按依赖顺序，全部必须逐项一致）

| 顺序 | 函数 | 依赖 | 要点 |
|---|---|---|---|
| 1 | `heredoc_scan_sources` | `_SHELL_NAMES_RE`、引号感知扫描 | 只剥离惰性体；`bash <<EOF`、`cat <<EOF \| sh`、`ssh host <<EOF` 保留；未闭合的 `<<` 保留 |
| 2 | `_single_command_detection_variants` | `_iter_shell_command_word_spans`（已在 C）、`_read_shell_word`（已在 C）、`os.path.basename` | 每个 executable 位置产出三连：`name+tail`、`name+bare`、`_normalize_command_for_detection(candidate)`；顺序不可变 |
| 3 | `_dequoted_escape` | — | `esc` 步在 bare 变体里按 shell 语义去引号 |
| 4 | `_env_split_payload` | `_shell_segment_tokens` | `env -S` 载荷拆成独立命令，追加到 pending |
| 5 | `_execution_flag_findings` | `-c`/`eval` 识别 | 载荷递归，受 `eval_depth` 限制 |
| 6 | `_lower_preserving_flags` / `_mask_quoted_strings` | 拆分/掩码 | 这些是**后续扫描阶段的变体**，不属于本项，但要一起排期 |

### 接口草案

```c
// 返回变体数量；每个变体以 length 前缀写入调用方缓冲（不暴露 NUL 假设）
int hx_command_variants(const uint32_t *cp, int n, int eval_depth, int floors,
                        hx_variant_sink *sink);
```

`sink` 由 Python 侧实现成回调或"先 dry-run 拿总长度、再取内容"两段式 —— 与 `hx_shell_scan` 的 cap/needed 约定一致。

### 验收

1. `variants_golden.json` **diffs=0**（367×3）；
2. 全量 `tests/tools/test_approval*.py` 不回归（当前 baseline：1842 passed / 12 skipped）；
3. 完成后 P4.3 才允许拼主循环。

### 估时

`heredoc_scan_sources` 约 1 天（最复杂，引号 + heredoc 语义交织）、`_single_command_detection_variants` 约 1 天、
`env -S` / `-c` 递归约 0.5 天、对拍收敛 1 天 → **3.5 天**，占 P4 八天总预算的大头。

### 侦察结果（P4.2 第 1 项的真实体量）

```
tools/approval_fetch_exec.py   205 行
tools/shell_heredoc.py         307 行   ← mask_heredoc_bodies_for_shell_scan 在这里
```

`heredoc_scan_sources` 本身只有 15 行，但它依赖的两块都不小：

| 依赖 | 位置 | 说明 |
|---|---|---|
| `mask_heredoc_bodies_for_shell_scan` | `shell_heredoc.py:294` | 区分 data consumer（`cat`，可替换原命令）与 code consumer（python/osascript，只能**追加**扫描）；**删除**而非置空（长空白会让 `\s*` 前缀二次回溯） |
| `_inert_heredoc_body_ranges` + `_replace_ranges` | 同文件 | 引号定界符 vs 未引号、`<<-` 去制表、终止符行保留（否则开符会与后续 heredoc 配对，把中间的命令藏起来） |
| `DownloadThenRunMatcher` | `approval_fetch_exec.py:188` | `shell_names_re` 驱动的"写了就跑"判定，缓存按正则串 |

**结论**：这一项不是"一个函数"，而是**一个 heredoc 语义子系统**（保留终止符行的原因、data/code consumer 的分野、删除而非置空的原因都是踩过坑的约束）。
按上面的估时，它独占 P4.2 的一半工时。

**下一步动作（写死，避免每次重新侦察）**：
1. 冻结 `mask_heredoc_bodies_for_shell_scan` 的 golden（两个 `code_consumers` 变体 × 367 语料 + heredoc 定向用例）；✅ **已完成**（381 用例 × 4 车道，104 KB，diffs=0）
2. 在 C 侧实现范围检测（复用一个壳扫描器：引号态 + `<<`/`<<-` 识别 + 终止符匹配）；
3. 对拍通过后再做 `heredoc_scan_sources` 的三元返回（`data_dropped` / `code_dropped` / `command`，顺序敏感）。

### 第 2 步的精确端口清单（读完全部实现后记录）

| 函数 | 行 | 职责 | 不可省的细节 |
|---|---|---|---|
| `_inert_heredoc_body_ranges` | 223–~300 | 主循环：按命令单元切分、收集 `specs`、逐 heredoc 找终止符 | **任意一个 `<<` 未知或未闭合 → 整体返回 `[]`**（宁可不掩码）；`command.rfind("<<")` 作为提前退出上界 |
| `_scan_heredoc_command_unit` | ~150 | 扫一个命令单元，返回 `(command_end, specs, unknown_operator, post_heredoc_list_operator, owner_start)` | 未知操作符、heredoc 之后紧跟列表操作符都要上报 |
| `_find_heredoc_close` | ~200 | 按 `delimiter` + `strip_tabs` 找终止符行 | `<<-` 去前导制表；定界符不匹配则该 heredoc 未闭合 |
| `_mask_simple_quotes` | 41 | 把惰性引号段置成占位，`$(...)`/反引号段保留 | 单引号无转义、双引号反斜杠感知；含替换的段**必须保留可见** |
| `_HEREDOC_RE` | `approval_parser_budget.py:126` | `<<(-?)[ \t]*(...)` | 定界符可为 `'q'` / `"q"` / `\\.` / 裸词四类，直接决定 `quoted` 标记 |
| consumer 正则 3 个 | 20–29 | 判定属主命令是否 `cat` / python / osascript | `data` 模式只认 `cat`；`code` 模式额外认 python/osascript；前置允许 `VAR=...` 与 `env` |

**体量判断**：状态机合计 **约 150–180 行**语义密集的 Python，且每条分支都对应一个已踩过的安全坑
（"未知就不掩码"、"含替换的引号段保留"、"heredoc 后列表操作符不掩码"）。这是 P4.2 里唯一不能靠"读一遍就写对"的部分，
必须按 golden 逐字节收敛 —— 因此它需要独立会话，不能与其他项混做。
