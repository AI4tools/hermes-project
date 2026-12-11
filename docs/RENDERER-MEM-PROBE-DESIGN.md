# 渲染进程内存探针（设计，未实施）

日期：2026-12-07 · 依据：gateway 侧已完成定性（无泄漏，620 MiB = 251 基线 + 51 真实库 + 318 活动态）

## 一、为什么只剩这一项

| 进程 | RSS | 占全部 |
|---|---|---|
| `Hermes.exe --type=renderer` | **864.9 – 904.8 MiB** | **38%** |
| gateway（Python） | 615 – 620 MiB | 27% |
| GPU | 163.4 MiB | 7% |
| Electron main | 142.3 MiB | 6% |
| 其余 | ~300 MiB | 13% |

gateway 侧已测清且无问题，因此唯一还有实质空间的是渲染进程。

## 二、外部为什么测不了

渲染进程命令行**没有 `--remote-debugging-port`**，CDP 无法注入；外部只能读到 RSS，读不到：

- JS heap 实际使用量（`performance.memory.usedJSHeapSize`）
- DOM 节点数（虚拟化是否真的在裁员）
- transcript 条目数（数据是否全量驻留）
- 图片/附件缓存占用

## 三、方案（只读探针，不改行为）

### 3.1 渲染侧

在渲染入口挂一个低频（默认 60 s）上报：

```ts
// apps/desktop/src/app/<probe>.ts — 仅在 window.hermesDesktop?.memProbe 存在时启用
const report = () => {
  const m = (performance as any).memory;
  window.hermesDesktop?.memProbe?.report({
    ts: Date.now(),
    heapUsed: m?.usedJSHeapSize ?? null,
    heapTotal: m?.totalJSHeapSize ?? null,
    domNodes: document.getElementsByTagName('*').length,
    transcriptItems: document.querySelectorAll('[data-transcript-item]').length,
    route: location.hash || location.pathname,
  });
};
setInterval(report, 60_000);
report();
```

### 3.2 主进程侧

`apps/desktop/electron/main.ts` 加一个 IPC handler，把上报追加到
`<hermes home>/logs/renderer-mem.jsonl`。**只写文件，不回传、不改 UI、不影响渲染。**

### 3.3 开关

- 仅当环境变量 `HERMES_RENDERER_MEM_PROBE=1` 时注册 IPC 与定时器；
- 默认关闭 → 打包产物行为完全不变。

## 四、验收

| 指标 | 目标 |
|---|---|
| 空会话 | 记录 baseline（预计 200–300 MiB） |
| 打开最大的会话（4,040 条） | 得到"每条消息 ≈ 多少 MiB" |
| 切换会话 3 次 | 观察 RSS 是否回落（判断有无释放） |
| 长会话滚动 1 分钟 | 确认 DOM 节点数是否被虚拟化限制住 |

用这四组数据决定改法：分级驻留（数据层）还是缓存上限（附件层）。

## 五、为什么不在此刻实施

需要改 `apps/desktop`（TS）+ **重新打包**才能生效，而打包会动到 release 产物与更新通道。按你的要求"不干扰主程序更新"，这一步必须在独立工作目录完成并单独验证，不能在当前会话里顺手改。

实施顺序（下次）：

1. 在 `perf/approval-native` 分支加 3.1/3.2/3.3；
2. `pnpm -C apps/desktop test` + `tsc --noEmit` 通过；
3. 用独立 `--user-data-dir` 构建产物启动，带 `HERMES_RENDERER_MEM_PROBE=1`；
4. 按第四节四组场景采集；
5. 结论出来再决定改哪一层。
