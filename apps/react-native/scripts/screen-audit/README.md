# Screen audit for 04A

Capture selected pages, panels, menus and confirmations on an isolated iOS Simulator in Dark and Light. The runner uses JavaScript handlers and local examples. Its screenshots and touch measurements complement the six user flows.

Studio lives at `/`. Step 00 shows the selected library. Steps 01–10 follow Settings → AI assistant → Open assistant → Conversations. Step 11 keeps the `/servers` deep link, while 11b reaches Connections from Studio. Run opens the editor, with Nodes and the workflow assistant reachable separately. Gallery is a Studio action. Environments opens from Settings, and legal pages are under About.

Steps 40 and 41 use each row's Pin or Unpin button in Nodes. The internal ID identifies the target even
if another row has the same name. The action must agree with the selected state. Step 40 finds output #9,
toggles it twice and opens its editor after returning to the original selection. Step 41 checks the
full nested ID #12:5:1 under a bypassed group. Back must show the expected set of actual Create rows,
regardless of order. Both steps verify that Bypass stays independent and restore the original pins and
bypasses on cleanup, including after a failed check.

List steps and check routing and fixture safety offline with plain Node. These commands require no simulator or running service.

```bash
node scripts/screen-audit/run.mjs --list
node --test scripts/screen-audit/navigation.test.mjs scripts/e2e/fixture.test.mjs
```

For captures, run in the existing `comfy-portal` tmux session after preparing the simulator as described below.

```bash
node scripts/screen-audit/run.mjs                      # everything, both themes
node scripts/screen-audit/run.mjs --only settings      # one area (or several, comma separated)
node scripts/screen-audit/run.mjs --only 4,52,103      # steps whose id starts with these
node scripts/screen-audit/run.mjs --theme light --out /tmp/audit
node scripts/screen-audit/run.mjs --theme dark --touch  # also check every tappable against the touch rule
node scripts/screen-audit/report.mjs                   # rebuild index.html only
```

Other options:
- `--device "iPhone 17 Pro"`: the simulator name.
- `--metro 127.0.0.1:8081`: the Metro address.
- `--keep-data`: leave the fake data in place afterwards.
- `--no-seed` reuses only a verified local fixture and never removes it.
- `--reload-every 20`: how many steps run between JS reloads.
- `--touch`: after each shot, measure every tappable on screen and check the touch rule (below). Writes `touch.json` and `touch.md`.

Output goes to `output/screen-audit/` (or `--out`). Keep older reports and their original manifests in their own directories.
- `shots/<id>-<theme>.png`: screenshots at 1310 px, made with `sips`. Full-size copies go to `$TMPDIR/comfy-portal-screen-audit-full`.
- `manifest.json`: one entry per shot, with route, how it was opened, theme, status (`ok` or `skipped` plus the reason) and duration. A run with `--only` merges into the existing manifest.
- `index.html`: the contact sheet, grouped by area. The problem notes come from `notes.json`.
- `run.log`: the step log.
- With `--touch`: `touch.json` (every tappable per shot: frame, hitSlop, hit area, nearest neighbour, the component that draws it) and `touch.md` (the ones that break the rule, per shot). An `--only` run merges into them.

`problems.md` (the ranked list) is written by hand and is never regenerated.

## Before you run it

1. Use an isolated simulator with a development client and no personal records. Keep the simulator used for delivery and its installed app intact.
2. Have Metro running and the app open. The script finds the inspector target itself through `http://<metro>/json/list`.
3. Ports 8188 and 8190 must be free. The script starts its own stub ComfyUI there and stops it at the end. It never starts or touches a real ComfyUI.

It needs plain Node 22, plus `xcrun` and `sips` from macOS. `ws` comes from the repo's `node_modules`. Nothing else is installed.

### Safety

- **Simulator only.** It considers only inspector targets whose device name matches the booted simulator (`--device`), so a phone connected to the same Metro under another name is never opened. Each candidate must also pass a sandbox check: the app's document directory has to be inside `CoreSimulator/Devices/<that simulator's UDID>/`. A target that fails is dropped before anything runs, so even a physical iPhone with the same name cannot be driven. The same check runs again after every reload.
- **Shared setup and cleanup.** Both tools use `scripts/e2e/fixture.mjs` for hydration, preflight, a random key slot, loopback examples, and ownership checks. A fresh run requires empty connection, workflow, gallery, job, chat and credential stores. These tools also visit the environment list, so saved environments stop the run. Existing data and unreadable stores must be handled on another isolated simulator.
- **Reuse.** `--no-seed` requires the local example provider, matching test key, loopback addresses and expected workflows on Studio. Same-name connections alone never authorize removal. A refused start has no cleanup rights. Each reload checks the simulator and the identities again. At the end the creating run restores the original preferences and removes its own sample data unless `--keep-data` was selected.
- **Confirmation and clipboard.** Delete and remove confirmations are cancelled. Clipboard steps replace both string methods for that step and stop if the replacement cannot be verified. The editable environment is created from the bundled Qwen definition. Cleanup checks the exact record before removing it.

## How it works

| File | Role |
| --- | --- |
| `run.mjs` | Entry point. Starts local stubs, verifies the fixture, runs each step with a timeout, captures screens, restores the fixture and builds the report. It also holds the step API (`class Ctx`). |
| `cdp.mjs` | Small CDP client: `eval` with a timeout, async `job` polling (no CDP call awaits a long promise), `waitFor`, `reload`, `screenshot` and the edge-brightness theme check. It also contains the in-app helper library installed as `globalThis.__audit`, which works through the fiber tree, stores, router and sheets. |
| `session.mjs`, `seed.mjs` | Share setup with the navigation benchmark and the e2e runner. Resolve each workflow within the verified connection. |
| `stub-server.mjs` | Fake ComfyUI over HTTP and WebSocket: object_info, models, queue, history, view, upload, workflow sync endpoints. Images are generated in memory. `startStubs` starts several; with `autoRun` a queued prompt finishes by itself (`scripts/e2e` uses it). Run it alone with `node stub-server.mjs 8188 [--auto-run]`. |
| `fake-data.mjs` | Lighthouse, Cabin, Harbour and their object_info. |
| `steps.mjs` | The declarative shot list. |
| `report.mjs` | Builds `index.html` from the manifest, the shots and `notes.json`. |
| `touch.mjs` | `--touch`: the in-app measurement and the touch-rule check. |
| `notes.json` | Problem notes keyed by step id, edited by hand. `_unreachable` lists what automation cannot reach. |

Each step runs from a clean state:
1. `t.open()` closes sheets, returns to Studio and uses the relevant controls or an explicit deep link.
2. Each theme gets a separate pass. Step 45b changes appearance while the queue is open.
3. The runner checks the screenshot's left-edge brightness against the theme and re-shoots if the theme had not settled.
4. A step that throws, or runs past `timeout` (default 45 s), is logged as `skipped` with the reason. Its `after` cleanup still runs, any state it stashed is restored, and the runner recovers. A hard failure reloads the JS bundle. If fixture identity or cleanup cannot be verified the run stops.

### Adding a step

Add an object to `steps` in `steps.mjs`:

```js
{
  id: '121-my-sheet', area: 'Sheets: Add', route: '/explore', how: 'Open the Add environment menu',
  run: async (t) => { await t.open('/explore'); await t.tap('environment-add'); },
  after: (t) => t.closeSheets(),   // undo anything the step changed
  settle: 1500,                    // ms before the screenshot
  timeout: 30000,
  expect: /Create environment/,       // optional: text that must be in the React tree
}
```

Then add its notes under the same id in `notes.json`.

The `t` helpers:

| Helper | What it does |
| --- | --- |
| `open(path, params?)` | Navigate from a clean state. |
| `press(match, { long, index, last, contains })` | Match by accessibility label or testID first, then by visible text. A string matches exactly; a RegExp matches a pattern. Pages further back in the stack stay mounted, so use `last: true` for the top one. |
| `tryPress`, `tap`, `ready`, `has` | Optional press, wait and press, wait for a matching action, or check whether one is mounted. |
| `menuItem(menu, row)` | Calls a row of an iOS 26 system menu (`NativeMenu`, found by its label) to reach what it opens, such as a confirm. The menu itself can't be opened or shot. |
| `type(match, text)`, `focus(match)`, `blur()` | Match an input by test ID, accessible name or placeholder. |
| `call('scroll', testID \| index, y)` | Scroll the node list or another mounted list. |
| `waitText(re)`, `waitRoute(re)`, `until(fn)`, `sleep(ms)` | Waiting. |
| `save(store, field, replacement?)`, `restore(store, field)` | Stash store state on the Node side, so it survives a reload. |
| `clipboard(value)` | Use local text for clipboard imports and intercept writes. |
| `stub.send(wsMessage)`, `stub.markDone(id)`, `stub.lastPromptId()`, `restartStub(port)` | Drive the stub. |
| `eval(expr)`, `call(fn, ...args)` | Escape hatches into the app. |

### Workarounds encoded in the steps

- **Expo dev menu and LogBox** pop up after a reload. `quiet()` closes them after every reload.
- **Closing sheets.** Calling `.dismiss()` on every sheet ref breaks later presents. `closeSheets()` only dismisses modals whose `mount` state is true, and calls `onClose` on open design-system sheets.
- **Previous rentals.** Only steps 69 and 70 add an old rental ID to the local fixture. They restore the saved connections afterwards.
- **Generation.** Driven by the stub. It echoes the prompt id the app sends, the runner pushes `execution_start`, `progress` and `executed` over the WebSocket, and `markDone` makes `/history` return two images.
- **Add model sheet.** It once stalled a manual session, so it has a short timeout. On a timeout the runner reloads and moves on.

## Limits

These can't be automated:
- **Native iOS menus (`NativeMenu`, UIMenu):** the Agent composer "+", the gallery selection ⋯, the media viewer ⋯, a Run card's held menu, and the subgraph layer's ⋯. They have no JS press handler. The viewer step calls `menuItem` to reach its confirmation. Node rows and groups expose dedicated option buttons.
- **The Run list is virtualised:** a card further down is not mounted until the list scrolls to it; `reveal()` in `steps.mjs` scrolls until it is.
- **System UI:** the document picker, photo picker and camera.
- **Live generation.** The fixture only simulates ComfyUI execution.
- **Keyboard shots:** these depend on the simulator showing the software keyboard (I/O > Keyboard > Toggle Software Keyboard).
- **Docs pages:** the guide, privacy and terms pages load the public docs site, so they need network access.

`notes.json` preserves earlier observations. Only fresh captures establish the current appearance.

## Touch check (`--touch`)

The rule: every tappable has a hit area of at least 44 × 44 pt, and different actions keep at least 8 pt between their hit areas, never overlapping. The check measures the running app, so it sees what a finger meets, not what the code says:

1. Every element with a press, long-press or input handler on the active screen (inactive stack screens stay mounted and are skipped), deduplicated by its native view.
2. Its frame from `measureInWindow`, plus its `hitSlop`, gives the hit area.
3. Fabric's `findNodeAtPoint` at its centre drops anything that isn't a target at that moment: covered (a page under an open sheet) or not hit-testable (a closed section, `pointerEvents="none"`). Nine points across it mark one that is partly under a surface, such as content scrolled under a floating bar or a sticky footer (or under a footer's button, a tappable outside its scroll view): where it is then isn't its layout, so it isn't checked.
4. Not counted: rows of one list touching each other, options of one segmented control (`Segments`, `NativeIconSegments`), a screen-wide backdrop, a toast and what it passes over, and the parts of a control drawn inside it (a search field's input and icon).

So the count in `touch.md` is meant as real problems: on a clean app it is 0.

"Drawn by" names the design-system or self-ui component that renders the tappable, read from their exports, so a fix there covers every screen that uses it; otherwise it names the screen's own component. Native menus (their rows are drawn by iOS) and gestures without a JS handler aren't seen. Run it in one theme: the geometry doesn't change with the theme.

