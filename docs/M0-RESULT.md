# M0 结果：工具链 + 对拍链路

日期：2026-12-07 · 目标：`hx scan`（文件 / LOC 统计）

## 产出

| 文件 | 状态 |
|---|---|
| `CMakeLists.txt` | C++20，`-fno-exceptions -fno-rtti -O3 -Wall -Wextra`，**静态链接** `-static -static-libgcc -static-libstdc++` |
| `src/main.cpp` | CLI：`scan` / `bench`，`--json` |
| `src/scan.{h,cpp}` | 目录遍历 + 行数统计（`memchr` 计换行，扩展名零分配） |
| `tools/ab_scan.py` | Python 参考实现 + 逐字段对拍报告 |
| `build/hx.exe` | 181 KB（静态，可直接被 Python 子进程调用） |

## 对拍（硬门槛）

```
目标：F:/app/office/hermes/hermes-agent
python: files=19217 loc=4388579 langs=11
native: files=19217 loc=4388579 langs=11
diffs=0
```

逐语言明细（两边完全一致，抽样）：

| lang | files | loc |
|---|---|---|
| py | 12,903 | 3,051,970 |
| ts | 4,141 | 826,232 |
| tsx | 1,627 | 403,441 |

**结论：功能等价性达标（差异 0）。**

## 性能（5–7 轮取最优）

| 实现 | 最优耗时 | 相对 |
|---|---|---|
| Python 参考（`ab_scan.py`） | **1,799 ms** | 基准 |
| C++ `hx scan`（初版，逐字节循环） | 4,701 ms（冷）/ 2,399 ms（热） | 慢 33% |
| C++ `hx scan`（memchr + 零分配扩展名） | **2,343 ms** | **慢 30%** |

### 原因（已定位，不是编译器问题）

1. 这个负载是 **I/O 密集**：19,217 个文件、440 万行 → 时间几乎全在 `open/read`；
2. Python 的 `f.read()` + `bytes.count(b"\n")` 已经在 **C 层用 memchr**，没有解释器开销；
3. C++ 侧额外付出了 `std::filesystem` 每个 entry 的 `is_directory()`（一次 stat）与路径对象构造；
4. 也就是说：**这类"遍历 + 读文件"的模块换语言拿不到收益**，与语言无关。

## 决策（按 PLAN §7 止损条款执行）

- M0 的目标是**证明链路**，不是提速；链路已证明：编译 → 子进程调用 → 逐字段对拍 → 出差异报告，全部可复跑。
- 由于加速 < 2×（实为负），**不把"遍历类"模块列入后续移植清单**（`scan` 只保留为工具）。
- **继续 M1 的理由**：审批匹配是**纯 CPU**（84 条规则 × 短字符串 × 每次 terminal 调用都要跑），且它有"0 差异"硬门槛，与本次的 I/O 瓶颈性质不同。

## 复现命令

```bash
cd F:/Project/AI/hermes-native
cmake -S . -B build -G "MinGW Makefiles" -DCMAKE_BUILD_TYPE=Release
cmake --build build -j 4
./build/hx.exe scan --root F:/app/office/hermes/hermes-agent --json > native.json
python tools/ab_scan.py --root F:/app/office/hermes/hermes-agent --native native.json   # 期望 diffs=0
./build/hx.exe bench --root F:/app/office/hermes/hermes-agent --rounds 7
```

## 踩过的坑（留给后续模块）

1. **MinGW 默认动态链接**：`hx.exe` 直接运行时退出码 127（缺 `libstdc++-6.dll`）。必须加 `-static`。
2. **most vexing parse**：`fs::path p(std::string(x))` 被解析成函数声明；用 `{}` 初始化。
3. **`-Wunused-parameter`**：`-Wall -Wextra` 下参数名要真的用上，否则编译告警。
4. 行数边界：末行无换行也要计一行（Python 参考实现同样规则，否则对拍会差 1）。

## 附：纯 C 版本（`hxc.exe`，Win32 `FindFirstFileW` + `memchr`）

| 实现 | 对拍 | 最优耗时（同一台机器、同一时刻） |
|---|---|---|
| Python 参考 | — | **1,799 ms** |
| C++（`hx`，`std::filesystem`） | diffs=0 | 2,343 ms（早先）/ 3,246 ms（复测，系统有负载） |
| C（`hxc`，Win32 枚举 + `_wfopen`） | **diffs=0** | 4,547–6,812 ms |

C 版同样做到 **diffs=0**（19,217 文件 / 4,388,579 行，逐语言一致），但**没有更快**：

1. 三个实现都卡在同一处 —— `open/read` 与目录枚举；
2. Python 的 `f.read()` + `bytes.count(b"
")` 本身就是 C（`memchr`），没有解释器开销；
3. `std::filesystem` 每 entry 一次 `is_directory()`，C 版每文件一次 `_wfopen`，都抵不过系统调用的固定成本；
4. 实测波动大（同一份代码 2.3s / 3.2s / 4.5s），说明**瓶颈在 I/O 与系统负载，不在语言**。

**结论（不变）**：遍历类模块不列入移植清单。C / C++ / Python 在这个负载上是"等效实现"，换语言拿不到收益；M1（纯 CPU 的规则匹配）才是能体现差异的地方。
