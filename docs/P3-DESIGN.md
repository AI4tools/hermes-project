# 高层下沉设计（word spans → C）：接口、依赖、验收

日期：2026-12-07 · 依据：native OFF 全量 profile（367 命令，wall 0.808 s）

## 一、为什么选这一层（profile 证据）

| 函数 | cumtime | 占比 | 调用次数 |
|---|---|---|---|
| `_iter_shell_command_word_spans` | **0.336 s** | **42%** | 9,285 |
| `_scan_shell`（其底座） | 0.281 s | 35% | 318,046 次 resumption |
| `_iter_shell_command_starts` | 0.239 s | 30% | 10,990 |
| `_read_shell_word` | 0.157 s | 19% | 12,950 |

四者互相包含，合并后可覆盖**约 75% 的检测耗时**。与失败的那 4 条"时间上界"测试指向同一个根因：每命令几十次小粒度调用 + 惰性短路。

## 二、C 接口（一次调用覆盖整条命令）

```c
typedef struct { int start, end, word_start, word_end; int is_wrapper; } hx_word_span;

// 返回 span 数；cap 不够时返回 -1 并写 *needed
int hx_word_spans(const uint32_t *cp, int n, int budget,
                  hx_word_span *out, int cap, int *needed, int *exceeded, int *remaining);
```

- 输入/输出均为**码点下标**（沿用 `hx_scan_cp` 的约定）；
- `budget` 语义与 `_scan_shell` 一致：每个词/字符的消费都要扣，超限在同一步停下并回 `exceeded`；
- 内部直接调用 `hx_scan_cp`（已通过 3,303 单元对拍），不另写扫描器。

## 三、需要一起下沉的依赖（缺一不可）

| 依赖 | 位置 | 处理 |
|---|---|---|
| `_iter_shell_command_starts` | `approval_detection.py:1418` | 合并进 C（`;`/`&`/`\|`/换行分段 + 重定向跳过） |
| `_read_shell_word` | `:1335` | 合并进 C（引号/转义/替换的单词切分） |
| `_skip_shell_whitespace` | `:1418` 附近 | C 内联 |
| `_SHELL_REDIRECTION_RE` | 模块级 | C 内联为前缀判定（`<`/`>`/`2>`/`&>`/`>|`） |
| `_ENV_ASSIGNMENT_RE` | 模块级 | C 内联（`NAME=value` 形态） |
| `_deobfuscate_shell_word_for_detection` | `:1335` 附近 | **不搬**：只影响 `name` 的判定，C 侧回传原始 word，Python 侧对 `word` 做既有处理 |
| wrapper 四张表 | `approval_wrappers.py` | **构建期生成** `wrapper_tables.inc`（`tools/gen_wrapper_tables.py`），禁止手抄 |
| `_is_query_option` | `approval_wrappers.py` | 同上，随表生成 |

原则：**数据表构建期生成、语义不复制**；C 只负责"位置与切分"，判断仍由 Python 侧既有的表决定（除已被生成进 `.inc` 的那几张）。

## 四、验收口径（与 M1 计划一致）

1. `tools/freeze_word_spans_golden.py` → **diffs=0**（367 命令，已冻结为闸门）；
2. 全量 `tests/tools/test_approval*.py` → **1842 passed / 12 skipped**（native OFF 为基准）；
3. 那 4 条时间上界测试（`does_not_backtrack_exponentially`、`stay_bounded_in_both_passes`）必须 < 2 s；
4. 367 命令总耗时目标 **< 300 µs/命令**（当前 1,083 µs）；
5. 回退：`HERMES_APPROVAL_NATIVE=0`。

## 五、风险与止损

| 风险 | 止损 |
|---|---|
| wrapper 表与 Python 漂移 | 表由脚本从 Python 源生成，CI 里 `--check` 比对 |
| 判断语义被搬错（安全路径） | 只搬"切分"，判断留在 Python；对拍闸门 diffs=0 |
| C 侧预算与 Python 不同步 | 复用已验证的 `hx_scan_cp` 预算逻辑 |
| 两天做不完 | 按计划止损：停手，保留 realpath 优化（−48%）作为最终成果 |

## 六、当前状态

- `perf/approval-native` 5 个提交；原生路径默认关闭；
- 码点索引 + C 内预算已修好（45 failed → 4 failed，剩余 4 条全是时间上界，见 `P2-RESULT.md` 第七节）；
- 闸门三件套已就绪：`freeze_shell_scan_golden.py`（步进流）、`freeze_word_spans_golden.py`（词跨度）、`ab_shell_scan.py`（C vs Python）。
