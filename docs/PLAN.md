# Hermes 原生模块迁移计划（C / C++ 第一轮）

> 状态：草案 v1 · 2026-12-07
> 目标仓库：`F:/app/office/hermes/hermes-agent`（及 fork `F:/Project/AI/hermes-fork`）
> 原生工程目录：`F:/Project/AI/hermes-native`
> 结论先行：**先捏软柿子（纯函数、可字节对拍、失败代价低），把"编译→调用→对拍→回滚"这条链路跑通，再碰语义重的东西。**

---

## 1. 目标与非目标

### 目标

1. 把**CPU 密集、边界清晰**的模块从 Python 换成 C/C++，降低单次调用耗时与内存抖动。
2. 每一步都可**对拍**（与 Python 版逐条比对），差异必须为 0 或可解释。
3. 每一步都可**回滚**：删除原生产物即回到现状，不改变 Hermes 的运行方式。

### 非目标（本轮明确不做）

- 不重写编排逻辑（agent loop、gateway、工具调度）——这些是 I/O 等待，换语言收益≈0。
- 不动渲染层（TS/TSX 1.23M LOC）——移植成本远大于收益。
- **不做 `state.db` 写入器**：它是并发 + 生命周期问题，C++ 在此风险最高，留到最后一轮或交给 Rust。
- 不改 `plugins/platforms/*`（Discord/Slack/Telegram/Feishu 共 ~20k LOC）：全程等网络。

---

## 2. 选型判据（C/C++ 优先，何时才退 Rust）

| 判据 | 结论 |
|---|---|
| ① 无跨线程状态（单写者队列、关停顺序、取消） | 无 → **C/C++** |
| ② 不跨语言边界（Python C-API / napi / C ABI） | 不跨 → **C/C++** |
| ③ 错误路径线性（半途失败不需要回滚图） | 线性 → **C/C++** |
| ④ 需要链接既有 C/C++ 资产（sqlite3 amalgamation、Win32、projdb） | 需要 → **C/C++** |
| 任一判据为"是/复杂" | 才考虑 Rust（本轮不启用） |

依据：本轮所有候选模块（扫描、规则匹配、像素比对、协议解析）都落在 ①②③④ 的 C/C++ 侧。

---

## 3. 模块清单与排序

| 序 | 模块 | 现状 | 判据满足 | 工作量 | 预期收益 | 风险 |
|---|---|---|---|---|---|---|
| M0 | `hx scan`：文件/LOC 统计 | 分散在 Python 脚本（如 projdb `fix_stats.py` 的活动） | ①②③④ 全满 | 0.5 天 | 低（主要验证工具链） | 极低 |
| M1 | `hx approval-check`：危险命令匹配 | `tools/approval_detection.py`（1,926 行 / **84 条正则**） | ①②③ ✅ | 1–2 天 | 高（每次 terminal 调用都跑） | 中（正则语义差异） |
| M2 | `hx imgdiff`：截图 / 图标像素比对 | Python + PIL 循环 | ①②③④ | 1 天 | 中高（CPU 密集） | 低 |
| M3 | `hx frame`：MCP / adb 帧解析 | Python JSON-RPC + 文本解析 | ①② 偏弱 | 2 天 | 中 | 中 |
| M4 | （暂缓）`state.db` 写入器 | `persistence/` 53.6k LOC | ①❌ ②❌ ③❌ | 5 天+ | 最高 | 最高（并发/生命周期） |

> M4 只作为"未来候选"记录在此，**不在本轮范围**。

---

## 4. 里程碑（每个都有可复现的验收命令）

### M0 · 工具链与对拍链路（软柿子）

**范围**：`hx scan --root <dir> [--json]`，统计每个扩展名的文件数与行数；跳过规则与 Python 参考实现完全一致（含"末行无换行也算一行"这一边界）。

**产出**：
- `F:/Project/AI/hermes-native/CMakeLists.txt`、`src/main.cpp`、`src/scan.{h,cpp}`
- `tools/ab_scan.py`：调用双方、逐字段比对、输出差异报告
- `docs/PLAN.md`（本文档）

**验收**：

```bash
hx scan --root F:/app/office/hermes/hermes-agent --json > native.json
python tools/ab_scan.py --root F:/app/office/hermes/hermes-agent --native native.json
# 通过标准：diff = 0；两边 total_files / total_loc / by_lang 完全一致
hx bench --root F:/app/office/hermes/hermes-agent --rounds 5   # 记录最优耗时
```

**通过标准**：字段完全一致（差异 0）；记录 C++ 与 Python 的耗时（预期 3–8×）。
**止损**：若两边结果不一致且 2 小时内无法定位，先只保留 CLI 骨架，不接回主流程。

---

### M1 · 审批规则匹配（真果子）

**范围**：把 84 条规则改成"字面量前置集 + 少量手写匹配器"，构建期编译成常量表。

**做法（写死，避免走偏）**：

1. 生成器 `tools/gen_rules.py`：解析 `approval_detection.py` 的规则源，产出 `rules.inc`（`{算子, 字面量, 类别}`）。
2. 运行期 `hx approval-check`：先 O(n) 串匹配前置集，命中后才进手写匹配器；无堆分配。
3. 不追求与 `std::regex` 等价——**不允许**把 Python 正则原样塞进 C++，那会引入语义漂移。

**验收**：

```bash
# 语料：1000 条真实命令（含历史日志里的 rm/del/format/git clean 样本 + 正常命令）
hx approval-check --batch corpus.txt --json > native.jsonl
python tools/ab_approval.py --corpus corpus.txt --native native.jsonl
# 通过标准：差异 = 0；单条 < 50µs（bench 10000 次取中位数）
```

**止损线**：**两天内差异 > 3 条 → 停手**，改为只在 Python 侧做"规则预编译 + 命中缓存"，不硬上 C++。
**回滚开关**：`HERMES_APPROVAL_NATIVE=0` 强制走 Python 实现。

---

### M2 · 像素比对

**范围**：截图/图标差异（现状是 PIL 逐像素）。

**产出**：`hx imgdiff --a x.png --b y.png --json`（返回均方差、最大通道差、差异像素计数），可选用 SSE2/AVX2。

**验收**：同一组图片，与 PIL 版数值一致（误差 ≤ 1 LSB）；同尺寸 1080p 图 ≥5× 加速。

---

### M3 · 协议解析

**范围**：MCP JSON-RPC 分帧 + adb 文本输出字段提取。

**验收**：喂 500 条抓包/日志样本，解析结果与 Python 版逐字段一致；错误样本必须**两边都报错**（不允许一边静默）。

---

### M4 · （暂缓）state.db 写入器

记录理由与前置条件，不排期：

- 需要单写者线程 + 有界队列 + 关停顺序 + WAL 语义；
- 已有日志证据：`state.db: in-process writer mutex unavailable within write patience`；
- 如需启动，前置条件是：先完成 M0–M2（证明工具链与对拍流程可靠），并接受 30–40% 工时用于 ASan 压测。

---

## 5. 工程约定

```
F:/Project/AI/hermes-native/
  CMakeLists.txt           # C++20, -fno-exceptions -fno-rtti -O3
  src/                     # 一个模块一个 .cpp/.h，main.cpp 只做 CLI 分发
  tools/                   # 生成器与对拍脚本（Python）
  corpus/                  # 对拍语料（命令样本、抓包样本、图片样本）
  docs/PLAN.md             # 本文档
  build/                   # 编译产物，不入库
```

| 约定 | 说明 |
|---|---|
| 标准 | C++20，编译期常量表优先，运行期不解析规则 |
| 异常/RTTI | 关闭（`-fno-exceptions -fno-rtti`） |
| 分配 | 热路径不分配；缓冲用 `thread_local` 复用 |
| 接入 | 第一轮只用**子进程 CLI**；`ctypes`/`pybind11` 留到 M3 之后 |
| 命名 | 函数 `hx_`/命名空间 `hx::`；一次提交只动一个模块 |
| 回滚 | 每个模块一个分支/tag；删除目录即恢复现状 |

---

## 6. 验收口径汇总

| 里程碑 | 命令 | 通过标准 |
|---|---|---|
| M0 | `ab_scan.py` | 差异 0；耗时记录 |
| M1 | `ab_approval.py` | 差异 0；< 50µs/条；开关可回退 |
| M2 | 图片对拍 | 数值一致（≤1 LSB）；≥5× |
| M3 | 解析对拍 | 逐字段一致；错误样本双报 |

---

## 7. 风险登记与止损

| 风险 | 触发信号 | 止损动作 |
|---|---|---|
| 正则语义漂移（M1） | 对拍差异 > 3 条且 2 天未收敛 | 停手，改 Python 侧预编译 |
| 构建环境漂移 | MinGW/CMake 升级后编不过 | 固定工具链版本（g++ 13.2 / CMake 4.3 已验证） |
| 接入引入延迟 | 子进程 spawn 成为瓶颈 | 改用常驻管道（一次 spawn 多次请求） |
| 语言收益不足 | M0 加速 < 2× | 停止后续模块，只保留 M0 作为工具 |
| 影响主流程 | 任何模块改动导致 Hermes 启动/更新异常 | 立即回滚该模块，主流程零改动是硬约束 |

---

## 8. 已落地文件（状态说明）

下列文件已存在但**未经编译验证**，作为 M0 的起点：

- `CMakeLists.txt`
- `src/main.cpp`
- `src/scan.h`
- `src/scan.cpp`

若方案调整（例如改目录或改命名），这些文件可以整体废弃重写，不影响仓库其余部分。
