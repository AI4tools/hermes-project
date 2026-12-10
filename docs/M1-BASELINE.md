# M1 基线：审批检测到底慢在哪

日期：2026-12-07 · 语料：367 条命令（48 个 `test_approval*.py` 里的命令字面量 + 13 条良性命令）

## 一、基线的绝对数字

```
corpus: 367 commands
python: best_total=518.0 ms   per_command=1411.5 us   (5 轮取最优)
flagged: 367/367（语料本身以危险样本为主，计数只用于确认"都有 verdict"）
```

**1.41 ms/命令** —— 比预期高一个数量级。它确实值得优化，但优化点不在正则。

## 二、cProfile（367 条命令，按 tottime 排序）

| 函数 | 调用次数 | tottime | 说明 |
|---|---|---|---|
| `nt._getfinalpathname` | 3,366 | **0.223 s** | 每命令 ~9 次**文件系统 realpath** |
| `approval_parser_budget._scan_shell` | 318,046 | **0.167 s** | 字符级 shell 扫描器（递归调用 ~866 次/命令） |
| `approval_detection._read_shell_word` | 12,950 | 0.037 s | 读 shell 单词（cum 0.124 s） |
| `approval_detection.scan` | 5,383 | 0.031 s | 规则扫描（cum 0.132 s） |
| `_iter_shell_command_word_spans` | 9,285 | 0.022 s | 词跨度枚举（cum 0.301 s） |
| `shlex.read_token` | 6,261 | 0.022 s | 标准库分词 |
| `re.Pattern.split` | 20,139 | 0.016 s | **正则本身合计 <3%** |

## 三、结论（推翻原 M1 假设）

原计划是「84 条正则表 → 常量表 + C 匹配器」。实测：

- **正则匹配在总时间里占比 < 3%**（`re.Pattern.split` 0.016s / 总 0.518s）；
- 真正的两块是：
  1. **`_getfinalpathname`：43%** —— 纯 I/O（每命令 9 次路径解析）；
  2. **`_scan_shell`：43%** —— 纯 CPU 的字符级扫描器（318k 次调用）。

所以「把正则表换 C」不解决问题，等于 M0 的翻版。正确顺序是：

| 优先级 | 动作 | 性质 | 预期 |
|---|---|---|---|
| **P1（先做）** | realpath 结果按命令内复用 + LRU 缓存（Python 层，零移植） | 消除重复 I/O | 砍掉 ~40% 时间 |
| **P2** | `_scan_shell` 移植到 C（纯函数：输入字符串 → token 边界数组） | 真正的原生候选 | 剩余时间里再砍一大块 |
| P3 | 正则表 | 收益 <3% | **不做** |

## 四、P2 的可行性判据（还没开工，先写死条件）

- 输入/输出：`scan(text) -> spans[]`，无堆分配（调用方给缓冲）；
- 对拍：同一语料 367 条 + 随机变异 500 条，span 序列**逐字节一致**；
- 门槛：`diffs=0` 且单命令 < 300 µs（当前 1,411 µs）才切换；
- 回滚：`HERMES_APPROVAL_NATIVE=0` 走 Python。

## 五、复现

```bash
VP=F:/app/office/hermes/installs/e17ddabffe927646/environments/adc277f9a3a74ae8b89d9f7bbdf3d9a6/venv/Scripts/python.exe
"$VP" F:/Project/AI/hermes-native/tools/m1_baseline.py     # 基线数字
# cProfile：见本文件第二节（脚本片段：对 corpus/commands.txt 全量跑 detect_hardline_command）
```
