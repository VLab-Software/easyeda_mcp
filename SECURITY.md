# Security Policy

EasyEDA Pro MCP runs locally and is designed to expose only the active EasyEDA Pro session to MCP clients you configure yourself.

## Supported Versions

Security updates are currently provided for the latest stable release.

## Reporting a Vulnerability

Please do not open a public issue for a suspected vulnerability.

Report security concerns through GitHub private vulnerability reporting if it is enabled for the repository. If private reporting is unavailable, contact the maintainer through the repository owner profile.

Include:

- affected version or commit
- operating system
- MCP client used
- EasyEDA Pro extension version
- clear reproduction steps
- expected and actual behavior

## Local Runtime Boundaries

- The WebSocket bridge listens on `127.0.0.1` by default.
- Among web pages, the bridge accepts only the EasyEDA Pro editor and addresses set in `EASYEDA_MCP_ALLOWED_ORIGINS`.
- MCP clients must be explicitly configured to run the local server.
- Inspection, navigation and export tools do not change the project.
- Project changes are prepared as a preview and applied only by `easyeda_confirmed_action` with an explicit confirmation text.
- `easyeda_call_api` runs only read methods of the EasyEDA Pro API. Orders, account data, network and disk methods are blocked.

Do not expose the bridge host or port to untrusted networks.
