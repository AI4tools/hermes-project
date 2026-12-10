# P2 进展：`_scan_shell` 的 C 孪生实现已对齐（0 差异），尚未接线

日期：2026-12-07 · 分支 `perf/approval-native` · 原生工程 `F:/Project/AI/hermes-native`

## 一、做了什么

| 产物 | 位置 | 说明 |
|---|---|---|
| 冻结语料 | `tests/tools/fixtures/shell_scan_golden.json`（228 KB） | 367 条命令 × 9 种 flag 组合 + 中段起始变体，每条一个 sha256 |
| 生成/校验脚本 | `tools/freeze_shell_scan_golden.py` | `--write` 生成、`--check` 校验（当前 0 差异） |
| C 实现 | `src/shell_scan.{h,c}` | 逐条镜像 `_scan_shell` 的步进语义（含 `_dollar_paren_end` / `_backtick_end` / 注释起始判定） |
| C CLI | `src/shellscan_main.c` → `hxs.exe`（87 KB 静态） | `hxs shellscan --corpus F --subst uq --brace --comments --start-half --repeat K --quiet` |
| A/B 脚本 | `tools/ab_shell_scan.py` | 逐组合重建 digest 并对比 golden |

覆盖的 flag 组合（全部取自真实调用点）：

```
default · subst=q+naive_backtick · comments · subst=u+brace · subst=q+comments
subst=uq+brace · subst=uq+brace+comments · subst=uq+stop_unterminated+comments · offset_half
```

## 二、对拍结果（硬门槛）

```
default                      n= 367 diffs=0
subst_q_naive_backtick       n= 367 diffs=0
comments                     n= 367 diffs=0
subst_u_brace                n= 367 diffs=0
subst_q_comments             n= 367 diffs=0
subst_uq_brace               n= 367 diffs=0
subst_uq_brace_comments      n= 367 diffs=0
subst_uq_stop_comments       n= 367 diffs=0
offset_half                  n= 367 diffs=0
TOTAL diffs=0
```

即：**3,303 个 (命令 × 组合) 单元，步进流逐字节一致**。

## 三、性能（同一语料、同一机器）

| 实现 | 一次全语料扫描 | 备注 |
|---|---|---|
| Python `_scan_shell` | **2.70 ms** | 9,286 步，纯生成器开销 |
| C `hxs --quiet` | **≈0.03 ms**（低于计时噪声） | 同 9,286 步，差值为负说明快一个数量级以上 |

换算：单命令约 **7.3 µs → <0.1 µs**。按检测器总耗时 1.07 ms/命令估算，扫描器约占 0.4 ms，理论可省 **~33%**。

## 四、为什么还没接线（明确的剩余工作）

1. **预算语义**：Python 版在扫描过程中按字符扣减 `budget` 并抛 `ParserBudgetExceeded`；C 版目前不参与预算。要等价，必须让 C 返回"消耗字符数"，并在超限时抛出**同一个异常、同一时点**（否则对抗输入下的拦截行为会变）。
2. **调用形态**：18 个调用点都按生成器消费；接线需要一个 `ctypes` 层把 C 的步进数组包成迭代器，且**不能**把每步都造成 Python 对象（否则省下的开销又还回去）。
3. **打包**：`hxs.exe` 现在是 CLI；进程内调用需要 `hxsh.dll`，还要决定二进制随包分发还是构建期生成。
4. 回退开关 `HERMES_APPROVAL_NATIVE=0` 已写进计划，未实现。

预计：**0.5–1 天**（含预算对齐 + 18 个调用点的回归）。

## 五、复现

```bash
cd F:/Project/AI/hermes-worktrees/approval-native
VP=F:/app/office/hermes/installs/e17ddabffe927646/environments/adc277f9a3a74ae8b89d9f7bbdf3d9a6/venv/Scripts/python.exe

"$VP" tools/freeze_shell_scan_golden.py --check          # golden 自身一致性：diffs=0
"$VP" F:/Project/AI/hermes-native/tools/ab_shell_scan.py  # C vs Python：TOTAL diffs=0
```
