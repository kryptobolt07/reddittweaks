# Brave memory probe

Use the probe when the user asks to inspect an already-running Brave tab. It holds one approved local DevTools connection for the run. The URL must match one open tab. Same-origin navigation stays in scope. A cross-origin navigation, renderer crash, disconnection, or the requested time limit ends collection.

Start with Node 22 or newer:

```sh
node scripts/live/brave-memory.mjs watch --url 'https://www.reddit.com/…' --seconds 1800
```

Approve Brave's remote-debugging prompt when it appears. The startup output contains the private Unix socket path and the JSONL log path. The default reads DOM, listener, JavaScript heap and Blink heap counters every two seconds. When the probe can confirm the renderer PID, it also reads RSS and anonymous RSS from Linux. A renderer navigation invalidates the old PID. Run `pid` to resolve it again.

```sh
node scripts/live/brave-memory.mjs send /path/to/control.sock status
```

| Command | Result |
| --- | --- |
| `status` | Latest counters, connection state and renderer PID |
| `pid` | Resolve the current renderer PID using a short trace marker |
| `tree` | Count the main document, accessible frame documents, open shadow roots and template contents. Report counts for the Removed and native feeds, including offscreen markers and virtualizer stack lengths. |
| `detached` | Report detached root tags and deduplicated subtree counts. This forces garbage collection and may pause the tab. It uses a temporary target session on the same connection and releases its inspector references afterward. |
| `alloc-start`, `alloc-report`, `alloc-stop` | Start JavaScript allocation sampling, report estimated bytes by stack frame, and stop sampling. |
| `stop` | End the run and leave Brave open |

The control socket accepts these commands only. The default run lasts 30 minutes, with a four-hour maximum and a one-second minimum interval. The probe stores aggregate counts under the ignored `artifacts/research/verify/brave-memory/` directory. It keeps the latest sample in memory and writes the time series to disk. Allocation reports omit script URL queries. The browser connection stays on loopback. Use `--port-file` for a different Brave user data directory.

Compare renderer-wide counters with the tree census carefully. The browser census may include documents and nodes beyond the selected page, and the page census cannot enter closed shadow roots or cross-origin frames. Detached-element counts show surviving trees with JavaScript wrappers. Retaining paths still require a successful heap snapshot or targeted instrumentation. Take full snapshots separately on a smaller reproduction when required.
