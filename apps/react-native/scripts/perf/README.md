# Navigation benchmark

Measures JS thread work in the iOS Simulator. The navigation plan starts in Studio (`/`), visits
`/servers`, `/explore`, `/gallery`, `/agent` and `/settings`, then returns to Studio each round.
These are deep links. The screen audit separately follows the visible 04A controls.
Keep results separate from earlier runs whose root opened a conversation.

For an offline check of all three plans and the shared fixture guards, run
`node --test scripts/screen-audit/navigation.test.mjs scripts/e2e/fixture.test.mjs`.
Run measurements only in the existing `comfy-portal` tmux session on an isolated simulator.

Each pass reports the following metrics.

- **JS busy**: the non-idle time of a Hermes CPU profile between one deep link and the next.
- **Worst frame**: the longest `requestAnimationFrame` interval in that window (the simulator runs at 60 Hz, so
  ~16.7 ms is a clean frame).
- **Hot spots**: self time per function and inclusive time per app function (`src/`), symbolicated through Metro's
  `/symbolicate`, over the warm switches.
- **Renders** (development only, one extra pass): how many components rendered per switch, on which route,
  why (mount, props, props that were shallow-equal so a memo would have skipped them, state, store, or a context
  whose value changed), and where each cascade started.

```bash
node scripts/perf/nav-bench.mjs                    # development and production bundles
node scripts/perf/nav-bench.mjs --mode prod        # production bundle only (--no-dev --minify)
node scripts/perf/nav-bench.mjs --mode dev --renders-only
node scripts/perf/nav-bench.mjs --root ../other-checkout --dev-port 8093 --prod-port 8094   # measure another checkout
node scripts/perf/nav-bench.mjs --scenario run     # open a large workflow's Run page and go back
node scripts/perf/nav-bench.mjs --scenario nodes   # open Nodes and return to Create on the same Run page
```

`--scenario run` starts at Studio. It opens the verified Studio connection’s *Harbour 50 nodes · subgraphs*
at `/workflow/<server>/run/<workflow>` and returns to Studio for each round. Each step waits 3.5 s by default.
The development pass counts mounted fibers, host views, editor rows, toolbar and sheet components.

`--scenario nodes` opens Harbour from Studio and measures the transition from Create to Nodes and back
for `--rounds` rounds, 2.5 s per step by default. This uses the same list and Back actions as the editor.
The bench installs `globalThis.__perfHooks` before mounting Run. Its `runNodes.open` and `runNodes.close`
actions work in both bundles, including production without a React DevTools hook. No pin or Bypass changes
are made. The development pass counts the Run panel, list, search, groups, rows and native menus.
It counts each mounted list pin button once by its full test ID, excluding the editor button and Create rows.
Both `run` and `nodes` count at 350 ms and again after each step settles.

Options:
- `--rounds 3`: passes through the pages. Round 1 is first visits (lazy modules, first mounts); rounds 2+ are warm.
- `--gap 1200`: ms between deep links.
- `--dev-port 8091`, `--prod-port 8092`: the script's own Metro instances, started from `--root` (this checkout by
  default) and stopped at the end. A Metro already on the port is reused (a long-lived one can serve stale code
  after edits; let the script start fresh ones). `--keep-metro` leaves the ones it started running.
- `--home 127.0.0.1:8081`: where the simulator is pointed back at the end, if a Metro runs there; `none` leaves it.
- `--no-seed` borrows an existing verified local fixture without removing it. `--keep-data` retains a new fixture.
- `--no-renders`, `--renders-only`, `--device "iPhone 17 Pro"`, `--out <dir>`.
- `--stub-ports 8188,8190`: two distinct loopback stub ports, separate from Metro. With another simulator of its own
  (`--device`) and other ports, a run can go on beside another task's.

Output goes to `$TMPDIR/comfy-portal-perf/<time>/` (or `--out`): `report.txt`, `results.json`, the symbolicated
`dev.cpuprofile` / `prod.cpuprofile` (open them in Chrome DevTools' Performance panel) and the Metro logs.

## How it works

1. Starts the stub ComfyUI servers from `scripts/screen-audit/` (ports 8188 and 8190, or `--stub-ports`, must be free), starts Metro,
   and loads its bundle in the simulator's dev client with
   `xcrun simctl openurl <udid> "exp+comfy-portal://expo-development-client/?url=…"`.
2. Attaches through `scripts/screen-audit/cdp.mjs`, which refuses any target whose app sandbox is not inside the
   booted simulator, so a phone on the same Metro is never driven. Uses the same empty-store checks, one-run
   key and restoration rules as the [screen audit](../screen-audit/README.md#safety). Matching names alone
   never authorize seeding or cleanup.
3. Installs `in-app.mjs` as `globalThis.__perf` (frame recorder, marks, and a wrapper on React DevTools'
   `onCommitFiberRoot` for the render counts), starts the Hermes sampling profiler over CDP, and deep-links with
   `xcrun simctl openurl <udid> comfyportal:///<page>`. The profile's clock is the app's `performance.now()`, so
   the marks split it per switch.
4. Verifies the same fixture before switching to the production bundle. Even after profiling errors, a run
   that owns a fixture reconnects to the development bundle for guarded cleanup and restores the preferred Metro.

iOS asks "Open in Comfy Portal?" for URLs simctl opens; the script pre-approves both schemes in the simulator's
`com.apple.launchservices.schemeapproval` defaults, as Detox and Maestro do. A prompt left from before stays on
screen until SpringBoard restarts (`xcrun simctl spawn booted launchctl stop com.apple.SpringBoard`).

Numbers move by about ±10 ms per switch between runs; compare runs with a few rounds each, made back to back.

A dev client switched from one Metro to another can crash (`EXC_BAD_ACCESS` in Fabric's
`Scheduler::uiManagerDidFinishTransaction`), and the run then waits for an inspector target that never comes; so the
script quits the app before it points it at a Metro, and every bundle starts in a fresh app.
