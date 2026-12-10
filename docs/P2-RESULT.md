# P2 结果：原生 `_scan_shell` 已完全对齐，但**接线是净亏**（实测）

日期：2026-12-07 · 分支 `perf/approval-native`（commit `b1eea9209a` 之后）

## 一、已完成且验证过的部分

| 项 | 结果 |
|---|---|
| C 孪生实现（`src/shell_scan.{h,c}`） | 与 Python 步进流**逐字节一致** |
| 对拍规模 | 367 命令 × 9 组合 = **3,303 单元，diffs=0** |
| 共享库 `libhxsh.dll`（74.7 KB） | 导出 `hx_shell_scan`，ctypes 可调 |
| ctypes 桥（`tools/approval_native_scan.py`） | `scan()` / `scan_fast()`（`struct.iter_unpack` 批量解包） |
| 接线（`approval_parser_budget._scan_shell`） | `HERMES_APPROVAL_NATIVE=1` 时派发到原生，默认关闭 |
| 预算重放 | 每步扣 1 + backtick 跨度按 `charge` 补扣，超限抛同一异常 |
| 原生 ON vs 冻结 golden | **diffs=0**（与原生 OFF 的参考流一致） |

## 二、关键实测：原生路径**更慢**

同一语料（367 条命令），同一进程内测 5 轮取最优：

| 配置 | 总耗时 | 单命令 |
|---|---|---|
| native OFF（纯 Python） | 397.6 ms | **1,083.5 µs** |
| native ON（字段级 ctypes 访问） | 879.2 ms | 2,395.8 µs（**慢 2.2×**） |
| native ON（`scan_fast` 批量解包后） | 573.1 ms | 1,561.5 µs（**仍慢 44%**） |

### 原因（已定位，不是实现粗糙）

1. **惰性是 Python 版的优势**：大量调用点形如 `any(...)` / `for ...: break`，命中即停；原生实现一次算完整串，**算了用不到的部分**。
2. **每命令 ~866 个 step**：即使批量解包，也要造 866 个 Python 元组；Python 版造的是同样的元组，但**只为真正消费到的前缀造**。
3. **ctypes 每次调用的固定成本**（参数编组、GIL 切换）叠加在每命令几十次 `_scan_shell` 调用上。
4. 字段级访问版本额外付出 ~1 µs/字段 × 4 字段 × 866 步 —— 这就是 2.2× 里的大头，换 `struct.iter_unpack` 后只降到 1.44×。

## 三、结论（P2 按原设想是死路）

**"把生成器换成原生"这个粒度不可能赢**，因为瓶颈不是"扫描算法慢"，而是"每命令 866 次小步交互 + 惰性短路"。
要真正吃到 C 的收益，必须把**更高一层的单元**整体下沉，让一次调用覆盖整条命令的全部扫描：

| 候选下沉单元 | 现状位置 | 一次 C 调用可替代 |
|---|---|---|
| `_iter_shell_command_word_spans` | `approval_detection.py:1472` | 9,285 次/367 命令的 span 枚举 + 内部全部 `_scan_shell` |
| `scan()`（规则扫描主循环） | `approval_detection.py:1421` | 5,383 次/367 命令，含规则表匹配 |
| `_read_shell_word` | `approval_detection.py:1335` | 12,950 次/367 命令 |

即：**从"换扫描器"改为"换分词/扫描的整层"**，接口变成"命令 → 词跨度/规则命中"，中间不再暴露 step 流。

## 四、当前状态（安全）

- 原生路径**默认关闭**（`HERMES_APPROVAL_NATIVE` 缺省 `0`），未接线时行为与改动前完全一致；
- live checkout 未受影响，`main` 未受影响；
- 分支上保留：C 实现、DLL、ctypes 桥、golden 语料、A/B 脚本、接线与回退开关。

## 五、复现

```bash
cd F:/Project/AI/hermes-worktrees/approval-native
VP=F:/app/office/hermes/installs/e17ddabffe927646/environments/adc277f9a3a74ae8b89d9f7bbdf3d9a6/venv/Scripts/python.exe

HERMES_APPROVAL_NATIVE=1 "$VP" tools/freeze_shell_scan_golden.py --check   # diffs=0
"$VP" tools/freeze_shell_scan_golden.py --check                            # diffs=0（对照）
F:/Project/AI/hermes-native/build/hxs.exe shellscan --corpus corpus/commands.txt \
  --subst uq --brace --comments --quiet --repeat 21                        # 纯 C 扫描耗时
```

## 六、全量审批套件（native ON）结果：**45 failed / 1797 passed / 12 skipped**（4:41:05）

对照：native OFF 时同一套件 **1842 passed / 12 skipped / 6:08**。

这不是"慢 44%"能解释的 —— 耗时 47×、45 条失败，说明原生路径有**两类真实缺陷**：

### 缺陷 1：UTF-8 字节偏移 ≠ Python 字符偏移（主因，覆盖多数失败）

`ctypes` 桥把 `text.encode("utf-8")` 交给 C，C 返回的是**字节偏移**；Python 的
`_scan_shell` 用**字符下标**。纯 ASCII 时两者相等，一旦出现隐藏字符 / 双向控制符就错位：

```
FAILED test_approval.py::...test_flags_exfil_and_hidden_characters[git c​heckout main && r​m -rf ./build-invisible ...]
FAILED test_approval.py::...test_flags_exfil_and_hidden_characters[echo safe ‮gnp.exe ...]
FAILED test_approval.py::TestNormalizationBypass::test_safe_commands_survive_normalization
```

**修法**：C 层改为按**码点**扫描（调用方先 `PyUnicode` → `uint32_t*`，或 C 自己解 UTF-8 并回传码点下标）。

### 缺陷 2：预算未在 C 内生效（线性时间保证失效）

```
FAILED test_approval_windows_hardline_scripts.py::test_bare_cr_runs_scan_in_linear_time[cr-delete-operand]
  "Get-Date" + "
ri x" * 16000 + "; x"   →  断言 < 2 s
FAILED test_approval_git_force_push.py::test_a_run_inside_the_push_segment_does_not_backtrack_exponentially
```

Python 版靠 `budget` 在扫描中途抛异常来保证线性时间；原生版一次算完整串，
对抗输入下退化为 O(n²)（`_dollar_paren_end` 递归 + 反引号重扫），并且异常时点不同。
**修法**：把 budget 传进 C，在每个 step 处检查并**在同一个 step 中止**，返回"已消耗 + 中止标记"。

### 结论

原生 `_scan_shell` 目前**只能在 ASCII 且非对抗输入下等价**，因此 `HERMES_APPROVAL_NATIVE` 必须保持默认关闭。
这也给高层下沉（word spans）定死了两条硬要求：**码点索引** + **C 内预算中止**，不是可选项。

## 七、修复结果：码点索引 + C 内预算（45 failed → 4 failed）

按第六节的两条修法重做了 C 层：

1. **码点索引**：C 改为吃 `uint32_t` 码点（Python 侧 `text.encode("utf-32-le")`），返回码点下标 —— 隐藏字符 / 双向控制符的错位问题消失；
2. **C 内预算**：`hx_scan_cp(..., budget, ..., exceeded, remaining)` 在每个 step 前扣减（含 backtick 的 `charge`），在 Python 会抛异常的同一步停下并回传 `exceeded`。

复测（`HERMES_APPROVAL_NATIVE=1`）：

| 项 | 修复前 | 修复后 |
|---|---|---|
| 步进流 golden | diffs=0 | **diffs=0** |
| 词跨度 golden | diffs=0 | **diffs=0** |
| 之前失败的 4 个文件 | — | **4 failed / 457 passed**（58 s，此前同批跑了几小时） |
| 全量套件 | 45 failed / 4:41:05 | 未重跑（预计仅剩这 4 条） |

### 剩余 4 条失败：全部是"时间上界"，不是语义

```
test_approval_git_force_push.py::...does_not_backtrack_exponentially[>& / &> / >|]
test_approval.py::TestQuotedCommandWordVariants::test_many_quoted_command_words_stay_bounded_in_both_passes
  assert time.monotonic() - start < 2   → 实测 ~3.2 s
```

根因是**惰性与"整串物化"的结构性冲突**：长输入时 Python 版每个 `_scan_shell` 调用只读到 `break` 处
（前缀），原生版每次把剩下的整串算完 → 调用点多时退化为 O(n²)。这与第二节"这一层换不赢"的结论一致，
且无法靠实现优化消除 —— 只能靠**下沉到更高层**（一次调用覆盖整条命令的所有消费）。

### 因此

- 原生路径保持默认关闭；
- 码点 + 预算这两条地基现在是对的，可直接被高层移植复用（word spans 的 C 实现应当调用 `hx_scan_cp`）。
