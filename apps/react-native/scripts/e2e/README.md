# End-to-end flows

One command runs the app's core user flows in the iOS Simulator with real taps and typing, and checks what each step must show or hide. [agent-device](https://github.com/callstack/agent-device) drives the app through its XCTest runner, so it sees what a person sees, including iOS 26's system menus.

```bash
pnpm e2e --retries 0 --home none       # one pass, keep the last bundle and leave 8081 alone
pnpm e2e --flow servers               # one flow (name, number or prefix; several comma separated)
pnpm e2e --metro-port 8096            # start or reuse this checkout’s Metro
pnpm e2e --list                       # print the flows and exit
node --test scripts/e2e/fixture.test.mjs  # storage checks in memory, no simulator
```

Other options:
- `--device "iPhone 17 Pro"`: the booted simulator to use. The runner refuses anything that isn't a booted simulator.
- `--home 127.0.0.1:8081`: the Metro to point the simulator back at afterwards (`none` leaves it on this run's bundle).
- `--retries 1`: extra attempts for a failed flow.
- `--video failed|all|off`: keep the recordings of failed attempts only (default), of every attempt, or record nothing. Only the Maestro flows are recorded (see Limits).
- `--out <dir>`: where the run's reports and artifacts go (default `output/e2e/<time>/`, gitignored).
- `--stub-ports 8288,8290`: the two stub ComfyUI ports.
- `--keep-data` leaves this run’s sample data on a disposable simulator. `--no-seed` reuses a previously kept, local e2e fixture on the same ports. Neither mode resets that data afterwards. A fresh run needs empty stores.

The six flows leave the clipboard alone. They type the address directly. The connection menu checks for Copy address without choosing it.

A run writes:
- `junit.xml`: one test case per flow, from its last attempt (each attempt's own report is in `junit/<flow>-<attempt>.xml`).
- `artifacts/<flow>-<attempt>/…/attempt-1/`: the replayed script, `result.txt`, step timings, and for a failure `failure.txt` and the recording.
- `metro.log`: the log of the Metro the run started.

A failure prints the step, its line and what the screen held, for example:

```
⨯ 01-servers.yaml 55.2s
    failed at: Replay failed at step 10 (assertVisible "Copy all addresses"): Maestro visible condition did not match. (…/flows/01-servers.yaml:line 29)
    Screen: 17 actionable ref(s) captured
      @e3 [other] "Ready · 30 ms · 127.0.0.1:8288 · cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync"
      @e7 [cell] "Edit connection"
```

## Before you run it

Use the agreed simulator with exclusive access. Keep a Release install available separately from the dev client. Check the backup against its file manifest and confirm native dependencies are compatible. Check the simulator’s original data before switching builds. If any records or credentials need protection, use an isolated local fixture. Never uninstall the app, erase the simulator or clear the keychain to prepare a run.

On the shared Mac, run Expo and iOS commands inside the existing `comfy-portal` tmux session in the assigned pane. Check the pane before use. Leave the existing Metro on 8081 alone.

1. Install agent-device (`npm i -g agent-device`; written against 0.20.10) and read `agent-device help workflow` once.
2. Confirm the simulator is booted and has the matching dev client installed. Only switch builds after device handoff.
3. Leave port 8096 (or `--metro-port`) and the stub ports free. The runner starts Metro for this checkout on 8096 unless one is already there. A Metro it reuses has to serve this checkout, or the flows run against other code.
4. Close your own agent-device sessions on that simulator (`agent-device close --session <name>`). A suite runs its own daemon and can't open the app while another daemon holds the simulator.

The run keeps its agent-device state (daemon, sessions, logs) in `<out>/agent-device` (`AGENT_DEVICE_STATE_DIR`; one you set yourself wins). Stopping its daemon before each flow therefore leaves other daemons alone, such as a timing driver or a session on another simulator. Device claims and the XCTest runner's build cache stay in `~/.agent-device`, shared: two runs still can't take the same simulator, and nothing is rebuilt.

agent-device's XCTest runner needs an Xcode that supports the host macOS. With one that is too old, macOS kills Xcode's `DTServiceHub` and every command times out with "failed to bless service hub" in the session's `runner.log`. Update Xcode and run `sudo xcodebuild -runFirstLaunch`. A simulator made with an older beta runtime then needs the current one (`xcodebuild -downloadPlatform iOS`, then `xcrun simctl upgrade <udid> com.apple.CoreSimulator.SimRuntime.iOS-27-2`); the upgrade keeps its apps and data.

## What a run does

1. Starts two stub ComfyUI servers (`startStubs` in `scripts/screen-audit/stub-server.mjs`). The first runs every queued prompt by itself (`autoRun`) and returns two images on the prompt's own output node, so Generate is checked without a real server. On that port the Studio alias (127.0.0.1) lists four remote workflows. The temporary connection (localhost) has an empty directory so its removal leaves no detached workflows. Cleanup still refuses to delete any unrelated history.
2. Starts Metro (or reuses it), loads its bundle in the simulator's dev client and attaches over CDP (`dev-client.mjs`). As in the screen audit, it only attaches to an app whose sandbox is inside that simulator, so it never drives a physical iPhone.
3. Turns off the dev menu's launch onboarding and floating Tools button for the run (they would cover the app after every relaunch), and puts back what was there at the end.
4. Verifies the simulator identity, waits for storage reads and checks for existing records. A matching name never authorizes a reset. `fixture.mjs` refuses to seed over connections, workflow history, gallery items, conversations, pending jobs, node settings, credentials and AI configuration. It keeps the original theme, Studio choices and current conversation reference in memory. `seed()` creates three local connections, five workflows, eight gallery items, four assistant conversations, a workflow chat and a fake key in a unique slot. Both the AI example endpoint and the ComfyUI stubs are local.
5. Runs each flow as its own `agent-device test` (with `--maestro` for the YAML ones), recording and a JUnit reporter, and runs a failed flow again up to `--retries` times. It passes the seeded ids to the flows as `${SERVER_ID}`, `${CABIN_ID}` and `${STUB_PORT}`. Before each one it stops an idle agent-device daemon and any XCTest runner or screen recorder a previous one left behind on that simulator, and waits until nothing claims the simulator.
6. For a normal run, checks the same simulator and the run’s own key slot before removing the examples. It leaves saved environments alone, restores the starting preferences and verifies the result. It stops the stubs, returns to the requested Metro and stops any Metro it started. Flow or cleanup failures produce a nonzero exit status. If cleanup is refused, inspect the failing check before making any changes.

Every flow starts with a cold launch into Studio. The dev client reopens the last bundle. The first three flows explicitly select Studio 4090 by connection ID, and Cabin is resolved within that connection. Add connection removes the new E2E stub through its own confirmation. Editing restores the original checkpoint before generation. After the integrated run, verify the original records, then hand the simulator back for Release installation.

## The flows

| Flow | What it checks |
| --- | --- |
| `01-servers` | Switch connection opens Connections. Selecting Studio shows Cabin. Manage Studio shows the address and the edit, copy and remove actions. Cancel editing and cancel removal after checking all eight imported and synced workflows and one local chat in the warning. Reselect Studio and verify Cabin after each cancellation. |
| `02-add-server` | Host includes the port. Name and token are optional. Connect with a blank host keeps the form open and displays Host is required. Enter a name and a local address, verify automatic selection, then remove only the new row and return to Studio. |
| `03-run` | Verify Cabin initially pins #2 and #5, then pin checkpoint #1 in Nodes. Change and restore the checkpoint. Search Nodes for output #7, open its editor by row and return. Pin Save with its own button and verify all four pins on Create. Unpin it, reopen the unpinned node and restore the two original pins. Generate, check both thumbnail names before touching either, select the first and verify an openable result. |
| `04-settings` | From Studio, check the selected appearance and all three choices. Visit Keys & tokens and AI assistant, return to Studio, then reopen Settings and enter Environments. |
| `05-environments` | Open search from the Environments bar, narrow the two examples, verify the empty state and clear the query to bring both rows back. |
| `06-agent` | Settings → AI assistant → Open assistant opens the seeded Qwen conversation. Verify Compact context, Reset sandbox and Delete conversation. Cancel deletion, verify the confirmation is gone and read the same last message. No AI message is sent. |

## Adding a flow

1. Explore the screen by hand first:
   ```bash
   agent-device open com.sillyl12324.comfy-portal --platform ios --device "iPhone 17 Pro" --session dev
   agent-device snapshot -i --session dev
   agent-device press 'id="servers-add"' --settle --session dev
   agent-device get attrs 'id="servers-add"' --session dev
   agent-device close --session dev
   ```
2. Write `flows/NN-name.yaml` (Maestro) by default. Line 1 is a `#` comment that says what the flow checks (`--list` prints it), then `appId: com.sillyl12324.comfy-portal`, `---` and `- launchApp: { stopApp: true }`. Use an `.ad` script only where the Maestro engine can't resolve a control (see Limits), and say why in its second comment line.
3. Wait for each screen before acting on it (`extendedWaitUntil` with a timeout; `wait <selector> <ms>` in `.ad`).
4. Check what must be true after each step: `assertVisible` and `assertNotVisible` (`.ad`: `wait <selector>`, `wait text "…"`, `is visible <selector>`). A selector can pin a label too: `is visible "id=\"model-selector\" label=\"Model: …\""`. A screenshot is not a check.
5. Leave the data as you found it, and never confirm anything destructive on data the flow didn't create.
6. Check the flow list and the in-memory fixture tests locally. On a shared device, run the flows together once during integrated acceptance.

Grammar: `agent-device help maestro` (the supported Maestro subset; `text` is a regular expression matched against labels, so escape `.`, `?` and `$`) and `agent-device help scripting` with the docs' [Replay & E2E](https://agent-device.dev/docs/replay-e2e) page. In `.ad` scripts quote selectors as JSON strings: `press "id=\"server-row-${SERVER_ID}\""`.

## Selectors

- **testID first**: `id: studio-settings`. Add a `testID` to a control a flow needs, named like the existing ones: kebab-case, by area and part (`add-server-host`, `connection-host`, `settings-environments`), with the record's id for one of many (`server-row-<id>`, `workflow-card-<id>`). Only add ids: no visual or behaviour change.
- A component that composes controls takes one `testID` and derives its parts: `SearchNoMatch` gives `<id>-clear`, `KeyRow` gives `<id>-add`, and `AppBar` gives `<id>-back`, `<id>-leading` and `<id>-trailing`. `TitleMenu` puts its id on the iOS system menu's button (`accessibilityIdentifier`), where UI tests can reach it.
- **Text** for what has no id of ours or where iOS hides it: the rows of a system menu (`text: Edit connection`), a confirm's title, cards named by seeded or flow-made data (`text: Open E2E stub`), and the search field (its `TextInput` isn't reported as its own element).
- Never coordinates.

## Limits

- **Simulator only.** A physical iPhone needs agent-device's XCTest runner signed with the owner's Apple team, which isn't set up.
- **Dev build only.** The seed and reset go through Metro's CDP, so the flows need the dev client and a Metro.
- **One run per simulator.** Another task driving the same simulator conflicts with a run; wait for it to finish.
- **Selector support varies by engine.** Maestro in agent-device 0.20.10 misses some native node controls and plain views carrying bar ids. `03-run` and `04-settings` use `.ad` selectors for those controls. The other flows use Maestro. All six start from visible Studio controls.
- **`.ad` scripts can't assert that something is gone** (0.20.10 has no `is absent`). In `03-run`, check the Pin or Unpin action and selected state on each visit, the editor's matching action, the total (2 → 3 → 4 → 3 → 2) and each expected Create row by ID. [Screen audit steps 40 and 41](../screen-audit/README.md) also compare the full mounted set, including unexpected rows.
- **`.ad` scripts aren't recorded:** with `--record-video` the recording holds the device that the script's `open` needs, and the run hangs.
- **One flow per `agent-device test`:** in one suite, 0.20.10 now and then starts a flow while the previous flow's session still holds the simulator (and leaves its recorder running), and its retries hit the same wall at once. The runner therefore runs, frees and retries flows one at a time.
- **Not covered yet:** the photo and document pickers, the camera, real cloud rentals, and anything that would send a message to an AI provider.
