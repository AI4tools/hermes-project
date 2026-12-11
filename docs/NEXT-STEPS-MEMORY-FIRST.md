# 下一步：内存优先（把力气从"换语言"转到"减少驻留"）

日期：2026-12-07 · 依据：本机实采 + 本会话实测

## 一、结论先行

**当前 Hermes 不是 CPU 密集，是内存密集。**

实采快照（22 个 Hermes 相关进程，4 秒采样，12 核）：

| CPU% | RSS | 进程 |
|---|---|---|
| 1.2 | **864.9 MiB** | `Hermes.exe --type=renderer`（聊天界面） |
| 0.4 | **619.1 MiB** | `python.exe -m hermes_cli.main`（gateway/后端） |
| 3.5 | 163.4 MiB | `--type=gpu-process` |
| 0.4 | 142.3 MiB | `Hermes.exe`（Electron main） |
| 0.0 | 86.3 / 42.7 MiB | 两个 `--type=utility` |
| 0.0 | 80.3 MiB | `ts-node app.js` |
| — | **合计 2,257 MiB，CPU 合计 6%** | 空闲态 |

渲染进程 + gateway = **1.48 GiB，占 66%**。

## 二、已测到的 CPU 热点（有数字）

| 位置 | 数字 | 来源 |
|---|---|---|
| 审批检测器（改前） | 1,411 µs/命令；realpath I/O 43%、shell 扫描器 43%、正则 <3% | 本会话 cProfile |
| 审批检测器（realpath 缓存后） | **734 µs/命令（−48%）** | 本会话实测 |
| 聊天滚动 | 每格 p95 60–80 ms，其中 **70–83% 是浏览器 DOM 内建**（`getBoundingClientRect` 216 ms、`scrollTo` 170 ms、Virtualizer 97 ms），React 仅 7–11% | 早前实测 |
| 本机 rAF | ≈10.0 ms（100 Hz），一滚轮格 100 px 硬跳 | 早前实测 |

## 三、原生（C/C++）路线的最终判定

| 层 | 结果 |
|---|---|
| 换 `_scan_shell`（生成器层） | 1.44× **慢**（惰性短路丢失） |
| 换 word spans（高层，一次调用覆盖整条命令） | 语料 **慢 4.5%**；30 B 慢 23%；2 KB 快 3%；20 KB 快 0.7% |
| realpath LRU（不换语言） | **−48%**，内存 ≈0 |
| 组件本身 | C 扫 9,286 step ≈0.03 ms vs Python 2.70 ms（**~90×**），但跨界成本吃掉收益 |
| 内存（嵌入主进程） | **+3.1 MiB**（PCRE2 817 KiB + utf8proc 2.2 MiB + 规则 57 KiB），可省的可变开销只有 **0.4 MiB** |

**结论**：嵌入式原生化在时间与内存上都不划算；原生化的正确形态是**独立进程 / 批量子进程**（3–6 MiB vs 28 MiB，90× 扫描速度），用于 CI 与批量审计。

## 四、下一步优先级

### P0 · 渲染进程 865 MiB（最大单项）

嫌疑：全量 transcript 驻留；虚拟化只裁 DOM、不裁数据。

可测指标：`transcript 消息数 × 平均大小` 与 RSS 的相关性；会话切换后 RSS 是否回落。
方向：分级驻留（近期 N 条常驻，其余落盘按需取）+ 会话切换释放。

### P1 · gateway 619 MiB（第二大）

嫌疑：模块图 + 平台适配器（Discord/Slack/Telegram/Feishu 合计 ~20k LOC）+ 会话缓存 + `state.db` 页缓存。

可测指标：`tracemalloc` top-20 分配点；按需导入前后 RSS 差。
方向：平台适配器延迟导入；`state.db` 连接数与 page cache 限额。

### P2 · 审批检测器（已收口，不再投入）

现状：−48%（1,411 → 734 µs/命令），内存 0.4 MiB 峰值。
剩余可做：无（原生化已证明不划算）。
保持：realpath LRU 已合入分支，等灰度。

### P3 · 原生线（P4 重写）用途重定位

不做"嵌入主进程"，改为**离线批量子进程**：
`hx-detect --corpus <dir>`，给 CI / 批量审计 / 构建期扫描用，吃 3–6 MiB 与 90× 扫描速度。
已完成的资产（PCRE2 157/157 编译 + 0 分歧、utf8proc NFKC 0 差异、八步归一化 0 差异）可直接复用，不必再投入变体生成与主循环 —— 除非 P3 的场景确实需要完整判定。

## 五、验收方式

| 项 | 目标 | 测法 |
|---|---|---|
| 渲染进程 | 865 → <500 MiB | 会话切换后 RSS 回落曲线 |
| gateway | 619 → <400 MiB | `tracemalloc` top-20 + 按需导入实验 |
| 检测器 | 734 µs/命令 | `tools/m1_baseline.py` |
| 批量子进程 | <10 MiB、>50× | `hx-detect` 对同一语料计时 + 峰值 RSS |

## 六、当前代码状态（不变）

- `perf/approval-native`：7 个提交，原生默认关闭；
- `hermes-native`：`d52c547` 起，含 P4.0/P4.1 全部产物与三份计划文档；
- `main` 与 live checkout 未动，`HERMES_APPROVAL_NATIVE=0`。
