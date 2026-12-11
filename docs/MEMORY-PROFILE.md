# 内存归因（阶段 0）：已测到的部分与仍然未知的部分

日期：2026-12-07 · 只读测量，未改动任何生产代码

## 一、总体现状（实采）

| 进程 | RSS |
|---|---|
| `Hermes.exe --type=renderer` | **904.8 MiB**（早前一次采样 864.9） |
| `python.exe -m hermes_cli.main`（gateway） | **619.1 MiB** |
| `--type=gpu-process` | 163.4 MiB |
| `Hermes.exe`（main） | 142.3 MiB |
| 其余（2 utility + ts-node + uv python ×2 等） | ~300 MiB |
| 合计 | **2,257 MiB**，空闲 CPU 6% |

## 二、gateway 619 MiB：模块归因（新解释器逐个 import 的 RSS 增量）

| 模块 | Δ RSS | 备注 |
|---|---|---|
| `gateway.run` | **79.1 MiB** | 主循环及其依赖树 |
| `plugins.platforms.feishu` | 61.2 | 单独 import 时（含共享依赖） |
| `plugins.platforms.slack` | 59.6 | 同上 |
| `plugins.platforms.telegram` | 57.5 | 同上 |
| `plugins.platforms.discord` | 49.1 | 同上 |
| `agent.context_compressor` | 41.2 | |
| `agent.auxiliary_client` | 38.1 | |
| `tools.mcp_tool` | 23.1 | |
| `tools.approval_detection` | 10.7 | 157 条规则已编译（早前测得 8.1） |
| `persistence` | 9.3 | |
| `hermes_constants` | 1.8 | |

**注意**：单模块数字包含共享依赖，不能相加（相加 430.6 MiB 会重复计数）。真实边际成本：

| 组合 | Δ RSS |
|---|---|
| 空基线 | 0.0 |
| 仅 `discord` | **47.5** ← 共享依赖的大头在这里 |
| 四个平台适配器一起 | **72.9** |
| `gateway.run` + 四个适配器 | **95.9** ⟹ 适配器在 gateway 已加载后只再加 **16.8** |

## 三、state.db 不是主因（已排除）

| 指标 | 值 |
|---|---|
| `state.db` 文件 | **330 MB**（315 MiB 页） |
| `state.db-wal` | 9.8 MB |
| `PRAGMA cache_size` | −2000（≈ **2 MiB** 页缓存） |
| `PRAGMA mmap_size` | **0**（未内存映射） |
| `journal_mode` | wal |

结论：**磁盘大但驻留小**，sqlite 页缓存只占约 2 MiB；不构成 619 MiB 的主因。

## 四、目前能得出的账（gateway）

```
619 MiB
 ├─ 模块图（gateway.run + 4 适配器 + 工具层）   ≈ 120 MiB   ← 已实测
 ├─ sqlite 页缓存                              ≈ 2 MiB     ← 已实测
 └─ 剩余 ≈ 500 MiB：会话/消息驻留、MCP 子进程缓冲、
    asyncio 缓冲、Python 对象碎片                        ← 未知，需进程内探针
```

## 五、渲染进程 904.8 MiB：无法从外部归因

- 进程命令行**没有 `--remote-debugging-port`**，无法用 CDP 注入 JS 读取 `performance.memory` / DOM 计数；
- 外部只能拿到 RSS，拿不到"消息数 / DOM 节点数 / heap 三者关系"。

要归因，必须加一个**只读探针**（二选一）：

| 方案 | 做法 | 影响面 |
|---|---|---|
| A. 调试端口 | dev 构建下加 `--remote-debugging-port=0`，仅本地回环 | 小，但需重新打包 |
| B. 应用内 HUD | 新增 IPC：`process.memoryUsage()` + DOM 节点数 + transcript 条目数，写入日志 | 小，可长期保留 |

## 六、下一步（按已测数据排序）

| 优先 | 动作 | 依据 | 预期 |
|---|---|---|---|
| **P1-a** | 平台适配器**延迟导入**（只加载已启用的平台） | 四个适配器在 gateway 之上仍有 16.8 MiB 边际；若未启用则完全省掉 72.9 MiB 的独立成本 | −17 ~ −70 MiB |
| **P1-b** | gateway 加**进程内 RSS 拆分探针**（`tracemalloc` top-20 + 会话/缓存计数） | 剩余 ~500 MiB 全是未知 | 找到真正的 500 MiB |
| **P0-a** | 渲染进程加只读探针（方案 A 或 B） | 无探针无法归因 904.8 MiB | 得到消息数↔RSS 曲线 |
| P3 | 原生线改离线批量子进程 | 已定 | <10 MiB、>50× |

## 七、复现

```bash
cd F:/app/office/hermes/hermes-agent
F:/app/office/hermes/tools/python-3.14.9+20261021-win32-x64/python.exe \
  F:/Project/AI/hermes-native/tools/mem_attribute_gateway.py
```
