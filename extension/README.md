# EasyEDA MCP Bridge Extension

This extension connects EasyEDA Pro to the local MCP bridge at:

```text
ws://127.0.0.1:8765
```

It is required for live editor access. Without it, the MCP server can start, but tools cannot inspect the open EasyEDA Pro session.

This extension is part of an independent open-source project for PCB enthusiasts and professionals. It is not affiliated with, endorsed by, or maintained by EasyEDA or its company.

## Build

Run from the repository root:

```bash
npm run setup:local
```

This creates:

```text
extension/dist/index.js
```

The manifest is:

```text
extension/extension.json
```

## Install

In EasyEDA Pro:

1. import or load the packaged extension
2. enable external interaction permission
3. open a schematic or PCB
4. use `Advanced -> MCP Bridge -> Reconnect` if it does not connect by itself
5. use `Advanced -> MCP Bridge -> Run Diagnostics` if you need extension-side status

## Verify

From your MCP client, run:

```text
Run easyeda_doctor.
```

Healthy output should show:

- extension connected
- bridge protocol compatible
- active document available

## PCB Design Rules (DRC)

Supports native PCB rule reads, edit previews, and confirmed updates (`CONFIRM editDrcRules <editId>`). See the [DRC Rule Editing guide](https://vlabsoft.org/easyeda_mcp/drc-rules).

## Notes

- This project is live-extension only; it does not parse `.epro` archives.
- Read, navigation, and export tools run directly.
- Project changes are previewed first and applied through `easyeda_confirmed_action`.
- Import the `.eext` again after each update of the MCP server. `easyeda_doctor` says when the two do not match.
- Connection defaults are defined in `extension/src/bridgeConfig.ts`.
