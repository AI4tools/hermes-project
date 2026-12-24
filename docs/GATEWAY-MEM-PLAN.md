# Gateway memory reduction — measured facts and plan

## Measured (production gateway, this machine)

```
pid 77128   RSS 528 MiB   private commit 914 MiB   threads 108   handles 790
children: browse.exe 12.5, cua-driver.exe 23.7, uvx.exe 3.7, bash/cmd x4, conhost x2
earlier idle steady state: 251 MiB (62 min, +5.6 MiB) with a 27.9 MiB library
earlier active state:      619-680 MiB
```

Private commit (914) far above working set (528) means ~390 MiB is committed but
not resident — Python arenas and thread-stack reservations that were never
returned. Threads (108) and handles (790) are the two outliers that no other
component of this app shows.

## Where the bytes most likely are (estimates, not measurements)

| Component | Estimate | How to confirm |
|---|---|---|
| Python interpreter + full import set | 150-200 MiB | `tracemalloc` snapshot after boot; count `sys.modules` |
| Thread stacks (108 threads) | 50-110 MiB | thread names via `sys._current_frames()` dump |
| Session objects resident (94 sessions) | 60-90 MiB | `gc.get_objects()` by type after idle |
| Retained tool output (commands, screenshots) | 50-150 MiB | sum `len(str)` over tool messages in live session state |
| SQLite connections + page cache | 30-60 MiB | `sqlite3` connection count + `PRAGMA cache_size` |
| MCP client buffers (browse/cua/uvx pipes) | 30-60 MiB | per-client read buffer sizes |

## Targets

1. **Thread count**: find the pool(s) that create 108 threads. Most likely the MCP
   client/executor layer and blocking tool calls. Collapse to one bounded pool
   (e.g. 8-16) or a single async queue. Target: <= 32 threads.
2. **Tool output retention**: outputs above a threshold (256 KB) spill to a file
   under the session's artifact dir, with the in-memory copy truncated to a head
   + tail + a path. Screenshots must travel as file paths, never base64, once
   they leave the turn.
3. **Session residency**: LRU eviction of idle sessions' in-memory message
   objects (disk is the source of truth; a reload is one SQL query).

## Acceptance (must be reproducible)

```
# before/after, same machine, gateway restarted between runs
psutil: rss, private, num_threads, num_handles
idle 60 s  -> record RSS
one long tool run (e.g. 5 MB command output) -> record RSS
after idle 60 s -> record RSS (must return near the pre-run value)
```

Pass criteria: threads <= 32, and RSS after a 5 MB tool run returns to within
20 MiB of the pre-run value. Regression: `pytest tests/gateway` green.

## Status

Discovery complete (numbers above). Implementation NOT started: it spans the MCP
client layer, tool-result plumbing and session store, and needs a full context
window to land with tests rather than a partial edit.
