# M1 结果：P1 已落地，P2 判定为"需专项"，P3 实测否决

日期：2026-12-07 · 语料 367 条命令 · 同一台机器、同一时段测量

## 一、P1（realpath 缓存）— 已落地

**问题**：`_getfinalpathname` 3,366 次 / 367 命令（≈9 次/命令），占 profile 的 43%。

**改动**：
- 新增 `tools/approval_realpath_cache.py`：`functools.lru_cache(maxsize=4096)` 包装 `os.path.realpath`；
- `tools/approval_detection.py`：临时目录与 operand 的 realpath 改走缓存；
- `tools/approval_home_fold.py`：用户 home 的 realpath 改走缓存。

**结果**：

| 指标 | 改前 | 改后 | 变化 |
|---|---|---|---|
| 单命令耗时 | 1,411.5 µs | **1,066.9 µs** | **−24.4%** |
| 367 条全量（最优） | 518.0 ms | **391.5 ms** | −126.5 ms |
| `_getfinalpathname` 调用 | 3,366 | 1,686 | 减半 |

**回归**：`pytest tests/tools/test_approval.py + test_approval_ansi_c_quoting.py` → **200 passed, 2 skipped**。

### P1b：把剩下的 realpath 也缓存掉（第二轮）

定位方式：monkeypatch `os.path.realpath` 统计调用点，40 条命令里 99 次调用中 **94 次来自
`approval_home_fold.py:173 _rewrite_resolved_hermes_home`**（`Path.resolve(strict=False)`，每命令 2.4 次）。

改动：该处改用同一个 LRU（`_cached_realpath(str(home))`）。

| 指标 | 原始 | P1 | P1b | 累计 |
|---|---|---|---|---|
| 单命令 | 1,411.5 µs | 1,066.9 µs | **734.1 µs** | **−48.0%** |
| 367 条全量 | 518.0 ms | 391.5 ms | **269.4 ms** | −248.6 ms |

**回归**：`test_approval.py + ansi_c_quoting + answer_allowlist` → **215 passed, 2 skipped**。

## 二、P2（`_scan_shell` → C）— 判定：需要专项会话，未仓促移植

改后 profile 的头号热点仍是它：

```
318,046 calls   tottime 0.163 s   (cum 0.217 s)   tools/approval_parser_budget.py:222 _scan_shell
```

即剩余时间里约 **40%** 在这一个生成器上。它不是一个简单循环，而是同时承载：

- 单/双引号状态机与转义（单引号内不处理转义）
- `$(` / 反引号 / `${}` 替换的识别（`subst="u"` / `"q"` 语义）
- heredoc（引号定界符 vs 未引号）
- 注释跳过、预算（`active()` 全局 budget）
- `stop_unterminated` / `naive_backtick` 两种历史行为开关

**为什么没有直接写 C**：这是**审批安全路径**，一旦语义偏差就是"该拦的没拦"。按计划门槛（318k 个 span 必须逐字节 0 差异），正确做法是：
1. 先冻结一份 span 快照语料（367 条 + 500 条变异，共 ~1k 命令 → 318k span）；
2. C 版逐 span 对齐，差异 > 3 条即停手（计划里的止损线）；
3. 通过后以 `HERMES_APPROVAL_NATIVE=0` 作回退开关接入。

预计工作量 **1.5–2 天**（写 + 对拍 + 回归），不属于本轮可顺手完成的范围。

## 三、P3（84 条正则表 → 常量表/C）— 实测否决

profile 中正则相关合计：

```
re.Pattern.split      20,139 calls   0.016 s
（其余 re 调用合计 < 0.02 s）
→ 占总时间 <3%
```

即使把匹配降到 0，收益上限也只有 3%，且要承担语义漂移风险（Python `re` 与 `std::regex` / 自写 matcher 不等价）。
**结论：不做。**

## 四、剩余可捞的便宜（下一步建议）

改后 profile：

| 热点 | tottime | 占比（对 391.5 ms 墙钟） |
|---|---|---|
| `_scan_shell` | 0.163 s | ~40% |
| `nt._getfinalpathname`（仍有 1,686 次） | 0.110 s | ~27% |
| `_read_shell_word` + span 枚举 | 0.058 s | ~14% |

第 2 项还有一半空间：剩下的 1,686 次来自 `_rewrite_resolved_hermes_home` 与 `normpath/abspath` 类调用，可以同样加 LRU（预计再省 10–15%，零风险）。

## 五、复现

```bash
VP=F:/app/office/hermes/installs/e17ddabffe927646/environments/adc277f9a3a74ae8b89d9f7bbdf3d9a6/venv/Scripts/python.exe
"$VP" F:/Project/AI/hermes-native/tools/m1_baseline.py         # 基线：1066.9 µs/命令
"$VP" -m pytest tests/tools/test_approval.py -q                # 回归：200 passed
```
