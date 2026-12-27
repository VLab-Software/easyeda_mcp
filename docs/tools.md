# Tools Reference

EasyEDA Pro MCP exposes **110 tools** across 11 categories. All inspection, tracing, navigation, and export tools are read-only (`readOnlyHint: true`).

## Tool Catalog

- **[Status & Context](#status-context)** (4 tools)
  - [`easyeda_doctor`](#easyeda_doctor) · [`easyeda_live_status`](#easyeda_live_status) · [`easyeda_get_context`](#easyeda_get_context) · [`easyeda_get_selection`](#easyeda_get_selection)
- **[Document Management, Project Tree & Canvas View](#document-management-canvas-view)** (11 tools)
  - [`easyeda_list_documents`](#easyeda_list_documents) · [`easyeda_open_document`](#easyeda_open_document) · [`easyeda_close_document`](#easyeda_close_document) · [`easyeda_render_document_view`](#easyeda_render_document_view) · [`easyeda_get_project_structure`](#easyeda_get_project_structure) · [`easyeda_list_teams`](#easyeda_list_teams) · [`easyeda_prepare_project_document`](#easyeda_prepare_project_document) · [`easyeda_set_indicator_markers`](#easyeda_set_indicator_markers) · [`easyeda_cross_probe_select`](#easyeda_cross_probe_select) · [`easyeda_manage_workspace_view`](#easyeda_manage_workspace_view) · [`easyeda_control_3d_camera`](#easyeda_control_3d_camera)
- **[Schematic Mutations, Batch Builder & Annotations](#schematic-mutations-lifecycle)** (10 tools)
  - [`easyeda_prepare_schematic_component`](#easyeda_prepare_schematic_component) · [`easyeda_prepare_schematic_wire`](#easyeda_prepare_schematic_wire) · [`easyeda_prepare_schematic_port`](#easyeda_prepare_schematic_port) · [`easyeda_prepare_schematic_bus`](#easyeda_prepare_schematic_bus) · [`easyeda_prepare_schematic_batch`](#easyeda_prepare_schematic_batch) · [`easyeda_prepare_schematic_pcb_sync`](#easyeda_prepare_schematic_pcb_sync) · [`easyeda_get_schematic_annotations`](#easyeda_get_schematic_annotations) · [`easyeda_prepare_schematic_annotation`](#easyeda_prepare_schematic_annotation) · [`easyeda_get_mutation_result`](#easyeda_get_mutation_result) · [`easyeda_cancel_mutation`](#easyeda_cancel_mutation)
- **[Search & Schematic Inspection](#search-schematic-inspection)** (9 tools)
  - [`easyeda_schematic_snapshot`](#easyeda_schematic_snapshot) · [`easyeda_get_schematic_nets`](#easyeda_get_schematic_nets) · [`easyeda_get_schematic_ports_buses`](#easyeda_get_schematic_ports_buses) · [`easyeda_compare_schematic_pcb`](#easyeda_compare_schematic_pcb) · [`easyeda_list_schematic_components`](#easyeda_list_schematic_components) · [`easyeda_get_component_pins`](#easyeda_get_component_pins) · [`easyeda_find_component`](#easyeda_find_component) · [`easyeda_find_net`](#easyeda_find_net) · [`easyeda_search_library`](#easyeda_search_library)
- **[Circuit Tracing & Verification](#circuit-tracing-verification)** (6 tools)
  - [`easyeda_run_schematic_erc`](#easyeda_run_schematic_erc) · [`easyeda_trace_net`](#easyeda_trace_net) · [`easyeda_trace_component`](#easyeda_trace_component) · [`easyeda_find_unconnected_pins`](#easyeda_find_unconnected_pins) · [`easyeda_validate_schematic_area`](#easyeda_validate_schematic_area) · [`easyeda_verify_connections`](#easyeda_verify_connections)
- **[PCB Layout, Batch Builder, Stackup, DFM & DRC Rules](#pcb-layout-drc-rules)** (37 tools)
  - [`easyeda_run_drc`](#easyeda_run_drc) · [`easyeda_run_pcb_dfm`](#easyeda_run_pcb_dfm) · [`easyeda_get_pcb_layers`](#easyeda_get_pcb_layers) · [`easyeda_get_pcb_stackup`](#easyeda_get_pcb_stackup) · [`easyeda_prepare_pcb_layer`](#easyeda_prepare_pcb_layer) · [`easyeda_get_routing_status`](#easyeda_get_routing_status) · [`easyeda_list_pcb_components`](#easyeda_list_pcb_components) · [`easyeda_get_pcb_pads`](#easyeda_get_pcb_pads) · [`easyeda_prepare_pcb_pad`](#easyeda_prepare_pcb_pad) · [`easyeda_get_pcb_annotations`](#easyeda_get_pcb_annotations) · [`easyeda_prepare_pcb_annotation`](#easyeda_prepare_pcb_annotation) · [`easyeda_prepare_pcb_component`](#easyeda_prepare_pcb_component) · [`easyeda_prepare_pcb_batch`](#easyeda_prepare_pcb_batch) · [`easyeda_get_board_outline`](#easyeda_get_board_outline) · [`easyeda_prepare_board_outline`](#easyeda_prepare_board_outline) · [`easyeda_prepare_pcb_routing`](#easyeda_prepare_pcb_routing) · [`easyeda_prepare_pcb_layout`](#easyeda_prepare_pcb_layout) · [`easyeda_get_pcb_tracks`](#easyeda_get_pcb_tracks) · [`easyeda_get_pcb_vias`](#easyeda_get_pcb_vias) · [`easyeda_prepare_pcb_track_via`](#easyeda_prepare_pcb_track_via) · [`easyeda_highlight_net`](#easyeda_highlight_net) · [`easyeda_get_copper_zones`](#easyeda_get_copper_zones) · [`easyeda_get_keepouts`](#easyeda_get_keepouts) · [`easyeda_prepare_copper_keepout`](#easyeda_prepare_copper_keepout) · [`easyeda_get_pcb_airwires`](#easyeda_get_pcb_airwires) · [`easyeda_get_pcb_placement_report`](#easyeda_get_pcb_placement_report) · [`easyeda_get_pcb_net_report`](#easyeda_get_pcb_net_report) · [`easyeda_get_pcb_net_classes`](#easyeda_get_pcb_net_classes) · [`easyeda_get_pcb_differential_pairs`](#easyeda_get_pcb_differential_pairs) · [`easyeda_get_pcb_length_groups`](#easyeda_get_pcb_length_groups) · [`easyeda_prepare_pcb_net_constraint`](#easyeda_prepare_pcb_net_constraint) · [`easyeda_get_pcb_3d_inspection`](#easyeda_get_pcb_3d_inspection) · [`easyeda_get_pcb_3d_view`](#easyeda_get_pcb_3d_view) · [`easyeda_prepare_pcb_external_import`](#easyeda_prepare_pcb_external_import) · [`easyeda_get_drc_rules`](#easyeda_get_drc_rules) · [`easyeda_prepare_drc_edit`](#easyeda_prepare_drc_edit) · [`easyeda_get_drc_edit_result`](#easyeda_get_drc_edit_result)
- **[Libraries, Custom Parts, Wizards, Navigation & Exports](#navigation-exports)** (24 tools)
  - [`easyeda_export_cpl`](#easyeda_export_cpl) · [`easyeda_export_bom`](#easyeda_export_bom) · [`easyeda_export_netlist`](#easyeda_export_netlist) · [`easyeda_export_gerber`](#easyeda_export_gerber) · [`easyeda_export_pdf`](#easyeda_export_pdf) · [`easyeda_export_image`](#easyeda_export_image) · [`easyeda_export_3d_model`](#easyeda_export_3d_model) · [`easyeda_export_project_archive`](#easyeda_export_project_archive) · [`easyeda_export_dxf`](#easyeda_export_dxf) · [`easyeda_export_manufacturing_package`](#easyeda_export_manufacturing_package) · [`easyeda_export_test_data`](#easyeda_export_test_data) · [`easyeda_export_eda_interop`](#easyeda_export_eda_interop) · [`easyeda_navigate_component`](#easyeda_navigate_component) · [`easyeda_navigate_region`](#easyeda_navigate_region) · [`easyeda_zoom_board`](#easyeda_zoom_board) · [`easyeda_get_device_details`](#easyeda_get_device_details) · [`easyeda_compare_devices`](#easyeda_compare_devices) · [`easyeda_verify_pin_pad_mapping`](#easyeda_verify_pin_pad_mapping) · [`easyeda_batch_lookup_devices`](#easyeda_batch_lookup_devices) · [`easyeda_list_libraries_and_cbbs`](#easyeda_list_libraries_and_cbbs) · [`easyeda_inspect_library_asset`](#easyeda_inspect_library_asset) · [`easyeda_prepare_library_wizard`](#easyeda_prepare_library_wizard) · [`easyeda_prepare_library_item`](#easyeda_prepare_library_item) · [`easyeda_prepare_symbol_pin`](#easyeda_prepare_symbol_pin)
- **[Front Panel Editor (`PNL_*`)](#front-panel-editor)** (3 tools)
  - [`easyeda_get_panel_snapshot`](#easyeda_get_panel_snapshot) · [`easyeda_run_panel_drc`](#easyeda_run_panel_drc) · [`easyeda_export_panel`](#easyeda_export_panel)
- **[SPICE Simulation Feasibility](#spice-simulation-feasibility)** (2 tools)
  - [`easyeda_evaluate_spice_support`](#easyeda_evaluate_spice_support) · [`easyeda_generate_spice_netlist`](#easyeda_generate_spice_netlist)
- **[Full EasyEDA Pro API Access](#full-api-access)** (3 tools)
  - [`easyeda_search_api`](#easyeda_search_api) · [`easyeda_call_api`](#easyeda_call_api) · [`easyeda_prepare_api_calls`](#easyeda_prepare_api_calls)
- **[Confirmation-Gated Actions](#confirmation-gated-actions)** (1 tool)
  - [`easyeda_confirmed_action`](#easyeda_confirmed_action)

::: info Common Timeout Parameter
Every RPC tool accepts an optional **`timeoutMs`** (`integer`, `1`–`120000`). Default is `10000` ms for fast lookups, `30000` ms for schematic analysis/BOM/netlist exports, and `60000` ms for Gerber/PDF exports and confirmed actions.
:::

::: info Which document is changed
Every `prepare` tool works on the active tab. Pass **`target`** (from any earlier result) to require a specific document; the parameter lists below do not repeat it everywhere. Without it, a prepare call is refused once with `active_document_changed` if another document became active since the last one reported to the client. Repeat the call to accept the new document. If the active document changes while a schematic, PCB or API mutation is running, the remaining writes are not sent (`document_changed`).
:::

---

## Status & Context

### `easyeda_doctor`

**Scope:** Local MCP Server (`readOnlyHint: true`, `idempotentHint: true`)

Returns a structured health diagnosis of the MCP server, WebSocket bridge endpoint, extension connection state, protocol compatibility, active document availability, and recommended `nextSteps`. When the installed extension is not the one that belongs to this server, `extension.expectedVersion` shows the right version and `nextSteps` says what to update.

**Parameters:** None (`{}`)

---

### `easyeda_live_status`

**Scope:** Local MCP Server (`readOnlyHint: true`, `idempotentHint: true`)

Quick connection check returning the cached extension handshake status and `bridgeEndpoint` (`ws://127.0.0.1:8765`).

**Parameters:** None (`{}`)

---

### `easyeda_get_context`

**Scope:** Editor RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Fetches live context from EasyEDA Pro: active project/document UUIDs, `splitScreenTree` (open tabs), `capabilities` (including per-method `drcRules`), and component/net counts.

**Parameters:**
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in milliseconds (`<= 120000`).

---

### `easyeda_get_selection`

**Scope:** Editor RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Inspects the user's active canvas selection on either schematic or PCB documents via `eda.dmt_SelectControl`, returning selected primitive IDs, component designators, and types.

**Parameters:**
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

## Document Management & Canvas View

### `easyeda_list_documents`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: true`, default timeout: `30000` ms)

Lists all documents belonging to the current EasyEDA Pro project and open editor tabs, detailing document identity, type (schematic, PCB, symbol, footprint), open/active status, tab IDs, and split screen layout.

**Parameters:**
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_open_document`

**Scope:** Editor RPC (`readOnlyHint: false`, `idempotentHint: true`, default timeout: `30000` ms)

Opens a document or activates an open tab in EasyEDA Pro, shifting input focus and canvas viewport. Provides readback confirmation and reports focus transitions (`previousTarget`, `currentTarget`, `focusChanged`).

**Parameters:**
- **`documentId`** (`string`, _optional_): Document UUID to open. The UUID of a schematic opens its first sheet.
- **`tabId`** (`string`, _optional_): Tab ID to activate if already open.
- **`target`** (`object`, _optional_): Expected document target specification (`{ documentId, documentType, projectId }`).
- **`splitScreenId`** (`string`, _optional_): Split screen ID to place the opened document into.
- **`activate`** (`boolean`, _optional_, default: `true`): Whether to bring focus and activate the tab.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_render_document_view`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Captures the visible canvas rendering viewport image in EasyEDA Pro (via `eda.dmt_EditorControl.getCurrentRenderedAreaImage`). Explicitly documents viewport limits and asserts target match.

**Parameters:**
- **`target`** (`object`, _optional_): Expected document target to guard against capturing wrong canvas.
- **`tabId`** (`string`, _optional_): Target tab ID if capturing a specific open tab.
- **`layers`** (`number[]`, _optional_): On the active PCB, show only these layers in the image, such as `[1, 11, 12]` for top copper, board outline and multi-layer. The layers that were visible come back afterwards. Get the ids from `easyeda_get_pcb_layers`.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

::: warning Viewport and Capture Limits
1. Captures only the currently rendered area of the active canvas viewport, not off-screen elements or entire multi-page projects.
2. The scale follows the current zoom level. Images over 1800 px are reduced and sent as JPEG.
3. Requires the editor canvas engine to have completed paint execution.
:::

---

### `easyeda_get_project_structure`

**Scope:** Project Read RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `15000` ms)

Returns the open project as a tree: boards, schematics, schematic pages, PCBs, front panels and assembly variants, plus the editor version and edition. Use it to get the UUIDs that `easyeda_prepare_project_document` needs.

**Parameters:**
- **`includeAssemblyVariants`** (`boolean`, _optional_, default: `true`): Include the assembly variants.
- **`timeoutMs`** (`number`, _optional_, default: `15000`): RPC timeout in ms.

---

### `easyeda_prepare_project_document`

**Scope:** Project Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `45000` ms)

Stages creating, opening, renaming, reordering or deleting projects and their documents. Nothing changes until it is confirmed with `easyeda_confirmed_action` (`action: "mutation"`). The preview of a deletion names the document, and a deletion is permanent.

**Parameters:**
- **`action`** (`string`, **required**): One of the actions below.
- **`projectFriendlyName`** (`string`, _optional_): Display name for `createProject` and `bootstrapProject`.
- **`projectName`** (`string`, _optional_): Internal name with letters, digits and hyphens.
- **`teamUuid`** (`string`, _optional_): Team from `easyeda_list_teams`. Default: personal space.
- **`folderUuid`** (`string`, _optional_): Destination folder.
- **`collaborationMode`**, **`fileFormat`** (`string | number`, _optional_): Project options of the EasyEDA Pro API.
- **`openAfterCreate`** (`boolean`, _optional_): Open the project after `createProject`. On unless `false`.
- **`openSchematic`** (`boolean`, _optional_): Open the first sheet after `bootstrapProject`. On unless `false`.
- **`createPcb`** (`boolean`, _optional_): Also create a linked PCB in `bootstrapProject`. On unless `false`.
- **`projectUuid`**, **`schematicUuid`**, **`schematicPageUuid`**, **`pcbUuid`**, **`panelUuid`** (`string`, _optional_): The document an action works on.
- **`boardName`**, **`originalBoardName`** (`string`, _optional_): The board an action works on.
- **`name`** (`string`, _optional_): New name for the `modify...Name` actions.
- **`description`** (`string`, _optional_): New text for `modifyProjectDescription`.
- **`pageOrder`** (`array`, _optional_): All page UUIDs of the schematic in the new order, for `reorderSchematicPages`.
- **`timeoutMs`** (`number`, _optional_, default: `45000`): RPC timeout in ms.

| Action | Needs |
| --- | --- |
| `createProject`, `bootstrapProject` | `projectFriendlyName`. `bootstrapProject` creates a project, schematic, PCB and board in one step |
| `openProject`, `modifyProjectDescription` | `projectUuid` |
| `createSchematic`, `createPcb`, `createPanel`, `createBoard` | Nothing |
| `createSchematicPage`, `deleteSchematic` | `schematicUuid` |
| `modifySchematicName` | `schematicUuid`, `name` |
| `reorderSchematicPages` | `schematicUuid`, `pageOrder` |
| `modifySchematicPageName` | `schematicPageUuid`, `name` |
| `deleteSchematicPage` | `schematicPageUuid` |
| `modifyPcbName`, `modifyPanelName` | `pcbUuid` or `panelUuid`, and `name` |
| `deletePcb`, `deletePanel` | `pcbUuid` or `panelUuid` |
| `modifyBoardName` | `originalBoardName`, `name` |
| `deleteBoard` | `boardName` |

::: warning Save Before Changing Projects
With unsaved changes EasyEDA Pro can stop to ask on screen, or drop the changes when it opens another project.
:::

---

### `easyeda_set_indicator_markers`

**Scope:** Editor View RPC (`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`, default timeout: `10000` ms)

Draws temporary review marks on the schematic or PCB canvas, or clears them. The marks are not part of the design.

**Parameters:**
- **`action`** (`"set" | "clear"`, _optional_, default: `set`): Draw the marks or remove them.
- **`markers`** (`array`, _optional_): Up to 200 marks for `set`. Each has a `type` (`point`, `circle`, `rectangle`, `line` or `arc`) and its coordinates: `x`, `y`, `r`; `left`, `right`, `top`, `bottom`; or `startX`, `startY`, `endX`, `endY`, `angle`.
- **`color`** (`object`, _optional_): `r`, `g`, `b` from 0 to 255, and `alpha` from 0 to 1.
- **`lineWidth`** (`number`, _optional_): Up to 50.
- **`zoom`** (`boolean`, _optional_, default: `false`): Zoom to the marks.
- **`tabId`** (`string`, _optional_): Tab to draw on. Default: the active tab.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_cross_probe_select`

**Scope:** Editor View RPC (`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`, default timeout: `10000` ms)

Selects objects on the schematic or PCB canvas, or clears the selection. When `primitiveIds` is given, the other lists are ignored.

**Parameters:**
- **`scope`** (`"auto" | "schematic" | "pcb"`, _optional_, default: `auto`): Canvas to select on. `auto` uses the active document.
- **`primitiveIds`** (`string[]`, _optional_): Up to 500 primitive IDs.
- **`components`**, **`pins`**, **`nets`** (`string[]`, _optional_): Up to 200 names each.
- **`clear`** (`boolean`, _optional_, default: `false`): Clear the selection instead.
- **`zoomToSelected`** (`boolean`, _optional_, default: `false`): Zoom to the selection.
- **`tabId`** (`string`, _optional_): Tab to zoom. Default: the active tab.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_manage_workspace_view`

**Scope:** Workspace Control RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `10000` ms)

Opens previews, arranges split screens, zooms to everything or closes a tab. Refused with `mutation_busy` while a change is being written, except for `zoom_all`.

**Parameters:**
- **`action`** (`"open_2d_preview" | "open_3d_preview" | "create_split_screen" | "tile_all" | "merge_all" | "close_tab" | "zoom_all"`, **required**): What to do.
- **`tabId`** (`string`, _optional_): Tab to act on. Required for `create_split_screen` and `close_tab`.
- **`splitScreenId`** (`string`, _optional_): Split screen in which a preview opens.
- **`direction`** (`"horizontal" | "vertical"`, _optional_): Direction of `create_split_screen`. Horizontal unless given.
- **`discardUnsavedChanges`** (`boolean`, _optional_): Must be `true` for `close_tab`, because EasyEDA Pro drops unsaved changes without asking.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_control_3d_camera`

**Scope:** Editor View RPC (`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`, default timeout: `10000` ms)

Reads or moves the camera of the 3D preview. Open the preview first with `easyeda_manage_workspace_view` (`open_3d_preview`). Here `target` is the point the camera looks at, not a document.

**Parameters:**
- **`action`** (`"get" | "set"`, _optional_, default: `get`): Read or move the camera.
- **`position`**, **`target`**, **`up`** (`object`, _optional_): Vectors with `x`, `y` and `z` for `set`.
- **`scale`** (`number`, _optional_): Zoom of the camera.
- **`isOrth`** (`boolean`, _optional_): `true` for an orthographic view.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

## Schematic Mutations & Lifecycle

### `easyeda_prepare_schematic_component`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Prepares a typed schematic component mutation (`create`, `move`, `update`, `delete`) with full preview, ID/designator resolution, and exact confirmation phrase. Does not modify the schematic until confirmed via `easyeda_confirmed_action`.

**Parameters:**
- **`action`** (`"create" | "move" | "update" | "delete" | "createShortCircuitFlag" | "createCbbSymbol" | "setNoConnect" | "replaceDevice"`, **required**): Mutation action to perform.
- **`component`** (`string`, _optional_): Primitive ID or designator (e.g. `'R1'`, `'U2'`) for `move`, `update`, `delete`, `setNoConnect`, or `replaceDevice`.
- `replaceDevice` puts another library device, with its symbol and footprint, in place of a component. `device` is an LCSC number or an object with `libraryUuid` and `uuid` or `name`. The designator and unique ID stay. After `easyeda_prepare_schematic_pcb_sync`, the part keeps its place on the PCB. The result lists pins that moved. To change only a footprint, edit a copy of the device in your library and use that copy.
- **`pins`** (`string[]`, _optional_): Pin numbers for `setNoConnect`. A pin that a wire touches is refused.
- **`noConnect`** (`boolean`, _optional_, default: `true`): For `setNoConnect`; `false` clears the mark.
- **`device`** (`string | object`, _optional_): LCSC part code, device name, or device query for `create` (e.g. `'10k 0603'`, `'C1523'`, `'ESP32'`). The part is looked up while the change is prepared, so check its name in the preview. An exact name wins over other search results, and an LCSC number that does not exist is an error.
- **`cbb`** (`string | object`, _optional_): Circuit Building Block, as UUID or object, for `createCbbSymbol`.
- **`x`**, **`y`** (`number`, _optional_): Coordinates for placement or absolute move.
- **`dx`**, **`dy`** (`number`, _optional_): Relative coordinate offsets for `move`.
- **`properties`** (`object`, _optional_): Properties to update. A name that EasyEDA Pro has no property for, such as `Tolerance`, becomes an attribute of the part. The change is read back, and a property the editor ignored is an error.
- **`designator`** (`string`, _optional_): Designator to assign or update.
- **`value`** (`string`, _optional_): Component value.
- **`footprint`** (`string`, _optional_): Refused with an explanation, because EasyEDA Pro does not change the footprint of a placed part. Use `replaceDevice`.
- **`rotation`** (`number`, _optional_): Rotation in degrees (`0`, `90`, `180`, `270`).
- **`mirror`** (`boolean`, _optional_): Mirror state.
- **`subPartName`** (`string`, _optional_): Sub-part name for multi-part components.
- **`addIntoBom`** (`boolean`, _optional_, default: `true`): Whether to include in BOM.
- **`addIntoPcb`** (`boolean`, _optional_, default: `true`): Whether to forward to PCB.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_schematic_wire`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Prepares a typed schematic wire or net label mutation (`createWire`, `modifyWire`, `deleteWire`, `addNetLabel`) with coordinate normalization, affected pin/connection analysis, and exact confirmation phrase. Does not modify the schematic until confirmed via `easyeda_confirmed_action`.

**Parameters:**
- **`action`** (`"createWire" | "modifyWire" | "deleteWire" | "addNetLabel"`, **required**): Wire mutation action to perform.
- **`wireId`** (`string`, _optional_): Primitive ID or primitive identifier for `modifyWire` or `deleteWire`.
- **`coordinates`** (`array`, _optional_): Flat coordinate array `[x1, y1, x2, y2, ...]` or list of point objects `[{ x, y }, ...]` representing wire segments (minimum 2 points).
- **`net`** (`string`, _optional_): Net name to associate with the wire or net label.
- **`color`** (`string`, _optional_): Wire stroke color (e.g. `'#008800'`).
- **`lineWidth`** (`number`, _optional_): Stroke width.
- **`x`**, **`y`** (`number`, _optional_): Coordinates for net label placement (`addNetLabel`).
- **`rotation`** (`number`, _optional_): Rotation angle for net label or flag (`0`, `90`, `180`, `270`).
- **`kind`** (`"label" | "flag"`, _optional_): Whether `addNetLabel` places a net label or a power or ground flag.
- **`flagType`** (`string`, _optional_): Kind of flag: `Power`, `Ground`, `AnalogGround` or `ProtectGround`.
- **`mirror`** (`boolean`, _optional_): Mirror state of the flag.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_schematic_port`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Prepares a typed schematic net port (hierarchical sheet or global connector) mutation (`createPort`, `modifyPort`, `deletePort`) with port type normalization (`input`, `output`, `bidirectional`, `unspecified`), coordinate validation, preview diff, and exact confirmation phrase. Does not modify the schematic until confirmed via `easyeda_confirmed_action`.

**Parameters:**
- **`action`** (`string`, **required**, enum: `createPort`, `modifyPort`, `deletePort`): Port mutation action to perform.
- **`name`** (`string`, _optional_): Net name assigned to the port (e.g. `'TXD'`, `'CLK'`, `'RESET'`). Required for `createPort`.
- **`portType`** (`string`, _optional_, enum: `input`, `output`, `bidirectional`, `unspecified`): Port signal direction.
- **`x`** (`number`, _optional_): X coordinate for port placement. Required for `createPort`.
- **`y`** (`number`, _optional_): Y coordinate for port placement. Required for `createPort`.
- **`rotation`** (`number`, _optional_, default: `0`): Rotation angle in degrees (`0`, `90`, `180`, `270`).
- **`color`** (`string`, _optional_): Optional color hex or name string.
- **`portId`** (`string`, _optional_): Target port primitiveId for `modifyPort` or `deletePort`.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_schematic_bus`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Prepares a multi-bit bus polyline or diagonal bus entry tap mutation (`createBus`, `modifyBus`, `deleteBus`, `createBusEntry`, `deleteBusEntry`) with syntax parsing (`NAME[start..end]`, `NAME[start:end]`, `NAME[A,B,C]`), coordinate validation, connectivity diagnostics, preview diff, and exact confirmation phrase. Does not modify the schematic until confirmed via `easyeda_confirmed_action`.

**Parameters:**
- **`action`** (`string`, **required**, enum: `createBus`, `modifyBus`, `deleteBus`, `createBusEntry`, `deleteBusEntry`): Bus or bus entry action to perform.
- **`name`** (`string`, _optional_): Bus name with syntax, e.g. `'DATA[0..7]'` or `'ADDR[15:0]'`. Required for `createBus`.
- **`coordinates`** (`array of numbers`, _optional_): Flat polyline coordinates `[x1, y1, x2, y2, ...]` (at least 2 points / 4 numbers) for bus polyline.
- **`lineWidth`** (`number`, _optional_): Bus stroke width.
- **`color`** (`string`, _optional_): Bus stroke color string.
- **`busId`** (`string`, _optional_): Target bus primitive ID for `modifyBus`, `deleteBus`, or attaching a bus entry.
- **`entryId`** (`string`, _optional_): Target bus entry primitive ID for `deleteBusEntry`.
- **`startX`** (`number`, _optional_): Start X coordinate for bus entry tap.
- **`startY`** (`number`, _optional_): Start Y coordinate for bus entry tap.
- **`endX`** (`number`, _optional_): End X coordinate for bus entry tap.
- **`endY`** (`number`, _optional_): End Y coordinate for bus entry tap.
- **`rotation`** (`number`, _optional_): Rotation angle for bus entry tap.
- **`net`** (`string`, _optional_): Net name for tapped signal (e.g. `'DATA0'`). Validated against parent bus signals.
- **`wireId`** (`string`, _optional_): Primitive ID of wire tapped by bus entry.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_schematic_pcb_sync`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Prepares a synchronization or board creation mutation between Schematic and PCB in EasyEDA Pro (`syncToPcb`, `syncToSchematic`, `createPcbFromSchematic`) with cross-domain discrepancy preview, before/after score evaluation, and exact confirmation phrase. Does not write until confirmed via `easyeda_confirmed_action`.

The `syncToPcb` preview names the parts that exist only on the PCB, because the import removes them, the parts whose footprint can be replaced, and how many pins are on another net. After the import the net of every pin is compared again: `verified` is true only when no part is missing and no pin is wrong, and `wrongPins` lists up to 20 that are. If a part that the preview did not name would be removed, the import stops with `stale_preview`.

**Parameters:**
- **`action`** (`string`, **required**, enum: `syncToPcb`, `syncToSchematic`, `createPcbFromSchematic`): Synchronization or board creation action to perform.
- **`boardName`** (`string`, _optional_): Document title for newly created PCB document (`createPcbFromSchematic`).
- **`layerCount`** (`number`, _optional_, default: `2`): Copper layer count for new board (`1` to `32`).
- **`width`** (`number`, _optional_, default: `100`): Board outline width in mm.
- **`height`** (`number`, _optional_, default: `80`): Board outline height in mm.
- **`schematicTarget`** (`object`, _optional_): Expected schematic document target to guard against drift.
- **`pcbTarget`** (`object`, _optional_): Expected PCB document target to guard against drift.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_schematic_annotations`

**Scope:** Schematic RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `20000` ms)

Lists the text notes, frames and polygons of the active sheet.

**Parameters:**
- **`includeTexts`**, **`includeRectangles`**, **`includePolygons`** (`boolean`, _optional_, default: `true`): What to list.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive data.
- **`limit`** (`number`, _optional_, default: `200`, max: `1000`): Maximum items of each kind.
- **`timeoutMs`** (`number`, _optional_, default: `20000`): RPC timeout in ms.

---

### `easyeda_prepare_schematic_annotation`

**Scope:** Schematic Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages creating, changing or deleting notes and drawings on the active sheet, or changing its title block. Nothing changes until it is confirmed with `easyeda_confirmed_action` (`action: "mutation"`).

**Parameters:**
- **`action`** (`string`, **required**): `createText`, `modifyText`, `deleteText`, `createRectangle`, `modifyRectangle`, `deleteRectangle`, `createPolygon`, `modifyPolygon`, `deletePolygon`, `createArc`, `deleteArc`, `createCircle`, `deleteCircle` or `modifyTitleBlock`.
- **`primitiveId`** (`string`, _optional_): Required for every `modify` and `delete` action, except `modifyTitleBlock`.
- **`x`**, **`y`** (`number`, _optional_): Position of a text, rectangle or circle.
- **`content`**, **`textColor`**, **`fontName`**, **`fontSize`** (_optional_): Text and its style.
- **`width`**, **`height`** (`number`, _optional_): Size of a rectangle.
- **`radius`** (`number`, _optional_): Radius of a circle.
- **`line`** (`number[]`, _optional_): Points of a polygon, `[x1, y1, x2, y2, ...]`.
- **`startX`**, **`startY`**, **`referenceX`**, **`referenceY`**, **`endX`**, **`endY`** (`number`, _optional_): Start, a point on the way and end of an arc.
- **`rotation`** (`number`, _optional_): Angle in degrees.
- **`color`**, **`fillColor`**, **`lineWidth`**, **`lineType`**, **`fillStyle`** (_optional_): Line and fill style.
- **`showTitleBlock`** (`boolean`, _optional_): Show or hide the title block.
- **`titleBlockData`** (`object`, _optional_): Fields of the title block.
- **`properties`** (`object`, _optional_): Fields to change with a `modify` action, as an alternative to the ones above.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_mutation_result`

**Scope:** Editor RPC (`readOnlyHint: true`, `idempotentHint: true`, default timeout: `10000` ms)

Queries the status, readback evidence, and verification of any prepared or applied mutation by `mutationId`. Safe and read-only; never automatically replays a mutation.

**Parameters:**
- **`mutationId`** (`string`, **required**): The `mutationId` returned during preparation.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

While a mutation runs in the background its status is `running`, and `progress` shows how far it is. The status `canceled` means that it was stopped and nothing was drawn.

---

### `easyeda_cancel_mutation`

**Scope:** Editor RPC (`readOnlyHint: false`, `idempotentHint: true`, default timeout: `10000` ms)

Stops a mutation that runs in the background, which today means native autorouting. EasyEDA Pro discards what the job had calculated, so the board stays as it was. No confirmation is needed. Query `easyeda_get_mutation_result` for the final status: a job that ends at the same moment can still be `applied`. Other mutations answer `not_cancelable`.

**Parameters:**
- **`mutationId`** (`string`, **required**): The running mutation.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

## Search & Schematic Inspection

### `easyeda_schematic_snapshot`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Builds a normalized snapshot of the active schematic: components, pins, wires, labels, nets, counts, `warnings`, and `confidence` (`high` | `partial` | `low`).

**Parameters:**
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include compact raw EasyEDA API payloads for fallback reasoning.
- **`allPages`** (`boolean`, _optional_, default: `true`): Collect across all schematic pages when exposed by EasyEDA Pro.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

**Native connectivity:** with `allPages: false`, the extension attempts
`sch_ManufactureData.getNetlistFile("mcp-native-connectivity", "Protel2")` and reads the returned
File in memory. It does not save an export or modify the schematic. The read has a 3-second budget
and a 2 MB limit. Only supported Protel2 component and net records are parsed.

The `nativeNetlist` result reports `status`, `format`, `matchedPins`, `conflicts`, and an optional
`reason`. Pins matched by an exact, project-unique designator and pin number use
`netSource: "native_netlist"`. Native membership takes precedence over geometric inference;
disagreements produce warnings. Conflicting native memberships remain unknown.

An absent member does not prove disconnection: exports may omit components. Missing APIs,
unsupported files, timeouts, duplicate designators, and unmatched pins retain explicit geometric
fallback. Multi-page snapshots currently do not apply native membership because page-local IDs
and duplicate references need a separate scoped reconciliation. This integration requires a real
editor check after reloading the rebuilt extension; parsing tests alone do not establish export
compatibility with every EasyEDA version.

### `easyeda_get_schematic_nets`

**Scope:** Schematic RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Queries native schematic nets from EasyEDA Pro per-sheet or project-wide via `eda.sch_Net`. Explicity reports whether native nets are available in the connected EasyEDA version, preserving clarity between native net declarations and heuristic geometric inferences. Empty or conflicting net data is explicitly marked as `inconclusive`.

**Parameters:**
- **`pageId`** (`string`, _optional_): Filter nets by specific schematic sheet/page ID.
- **`pageIndex`** (`number`, _optional_): Filter nets by page index.
- **`allPages`** (`boolean`, _optional_, default: `true`): Collect nets across all schematic sheets.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw net records from EasyEDA API.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_schematic_ports_buses`

**Scope:** Schematic RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `15000` ms)

Inspects net ports (hierarchical/sheet connectors and global net flags), multi-bit buses (`sch_PrimitiveBus`), and diagonal bus entry taps (`sch_PrimitiveBusEntry`) in the active schematic. Parses bus name syntax (`NAME[start..end]`, `NAME[start:end]`, `NAME[A,B,C]`), expands signal sets, checks connectivity distances, and flags diagnostics for dangling taps, bus signal mismatches, and conflicting port directions.

**Parameters:**
- **`includePorts`** (`boolean`, _optional_, default: `true`): Whether to include net ports.
- **`includeBuses`** (`boolean`, _optional_, default: `true`): Whether to include multi-bit buses.
- **`includeBusEntries`** (`boolean`, _optional_, default: `true`): Whether to include bus entry taps.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive records.
- **`target`** (`object`, _optional_): Expected active schematic target to guard against document drift.
- **`timeoutMs`** (`number`, _optional_, default: `15000`): RPC timeout in ms.

---

### `easyeda_compare_schematic_pcb`

**Scope:** Project / Cross-Domain RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Performs comprehensive cross-domain differential analysis between Schematic and PCB documents. Identifies unplaced schematic components, untracked PCB parts, package/footprint mismatches, pin/pad count discrepancies, unrouted nets, and overall project synchronicity score (`syncScore`, 0–100%). Generates prioritized recommendations for syncing or board generation.

**The net of every pin.** `pins` compares the net of each schematic pin with the net of its pads, so a part with two pins swapped is found although all net names match.
- `mismatches`: the first 100 wrong pins, each with `pin` (such as `U1.3`), `schematicNet`, `pcbNet` and `problem` (`wrong_net`, `not_connected_on_pcb`, `connected_only_on_pcb` or `no_pad`). `summary.mismatchedPinCount` counts all of them.
- `renamedNets`: nets with another name on the PCB that join exactly the same pins. The connections are right.
- With no schematic or PCB in front, such as on the start page, nothing can be read and the tool fails with `no_design_document`.
- `compared: false` with a `reason` when one side could not be read. The status is then `names_in_sync` at best, never `in_sync`.

The netlist of the editor covers every sheet of the schematic, open or not. It is only available with a schematic tab in front, so from a PCB the tool opens the schematic of the same board for a moment and then goes back. If that netlist cannot be read, only open sheets are compared and `warnings` names the others, whose components may show as `pcb_only`.

**Parameters:**
- **`schematicTarget`** (`object`, _optional_): Expected schematic document target.
- **`pcbTarget`** (`object`, _optional_): Expected PCB document target.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_list_schematic_components`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists normalized schematic components with designator, value, name, footprint, coordinates, and key properties.

**Parameters:**
- **`query`** (`string`, _optional_): Text filter matched against designator, value, name, or footprint.
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum components returned.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive fields.
- **`allPages`** (`boolean`, _optional_, default: `true`): Collect across all schematic sheets.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_component_pins`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Returns all known pins for a schematic component, including pin number, pin name, coordinates, and connected net.

**Parameters:**
- **`query`** (`string`, **required**): Component designator or search text (e.g., `"U1"`, `"USB1"`).
- **`includeRaw`** (`boolean`, _optional_, default: `true`): Include raw pin metadata.
- **`allPages`** (`boolean`, _optional_, default: `true`): Search all schematic pages.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_find_component`

**Scope:** Schematic / Project RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Searches the active project for components matching a designator, value, name, footprint, or property string.

**Parameters:**
- **`query`** (`string`, **required**): Search string (e.g., `"U1"`, `"TPS"`, `"0402"`).
- **`limit`** (`number`, _optional_, default: `20`, max: `100`): Maximum results returned.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_find_net`

**Scope:** Schematic / PCB RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Searches nets by exact or partial name and returns matching net metadata and pin connections.

**Parameters:**
- **`query`** (`string`, **required**): Net name or substring (e.g., `"GND"`, `"VBUS"`, `"SDA"`).
- **`limit`** (`number`, _optional_, default: `20`, max: `100`): Maximum nets returned.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_search_library`

**Scope:** Library RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Searches the official EasyEDA component catalog and JLCPCB/LCSC device database by keyword, manufacturer part number, or LCSC part code (e.g., `C1523`, `ESP32`, `0402 10k`). Returns package details, manufacturer, stock availability, and JLCPCB Basic/Extended part status.

**Parameters:**
- **`query`** (`string`, **required**): Keyword, manufacturer part number, or LCSC part code.
- **`limit`** (`number`, _optional_, default: `20`, max: `100`): Maximum devices returned.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

## Circuit Tracing & Verification

### `easyeda_run_schematic_erc`

**Scope:** Schematic RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `60000` ms)

Executes the native EasyEDA Pro Electrical Rules Check (ERC) on the active schematic document via `eda.sch_Drc.check`. Reports exact rule violations, severity (`error` | `warning`), affected primitive IDs, and page numbers. When native ERC is unavailable in the connected EasyEDA version, reports capability as unavailable rather than masquerading geometric heuristics as native ERC.

**Parameters:**
- **`strict`** (`boolean`, _optional_, default: `true`): Enforce strict electrical rule checking mode.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_trace_net`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Traces a schematic net and returns every connected pin, component, wire segment, net label, and port with connection evidence.

**Parameters:**
- **`net`** (`string`, **required**): Net name to trace (e.g., `"GND"`, `"VCC_3V3"`, `"CC1"`).
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive data.
- **`allPages`** (`boolean`, _optional_, default: `true`): Trace across all schematic pages.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_trace_component`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Traces all nets and peer pins connected to a specific schematic component, grouped by pin.

**Parameters:**
- **`query`** (`string`, **required**): Component designator or query (e.g., `"USB1"`, `"U5"`).
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive data.
- **`allPages`** (`boolean`, _optional_, default: `true`): Trace across all schematic pages.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_find_unconnected_pins`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Identifies schematic pins that do not resolve to any confirmed net in the normalized schematic graph.

**Parameters:**
- **`query`** (`string`, _optional_): Only the pins of components whose designator matches.
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum pins returned.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw pin data.
- **`allPages`** (`boolean`, _optional_, default: `true`): Check all schematic pages.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_validate_schematic_area`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Runs read-only heuristic checks (`pin_without_net`, `single_pin_net`, `single_node_net`, `similar_power_net_names`, `power_net_without_detected_capacitor`) around one component or on the full schematic.

**Parameters:**
- **`focusComponent`** (`string`, _optional_): Designator at the center of the area to check, such as `U1`. Without it the full schematic is checked.
- **`maxHops`** (`number`, _optional_, default: `4`, max: `20`): How far from `focusComponent` the area reaches.
- **`expectedPowerNets`** (`string[]`, _optional_): Net names to treat as power. Default: common `VCC` and `VDD` names.
- **`expectedGroundNets`** (`string[]`, _optional_): Net names to treat as ground. Default: common `GND` and `VSS` names.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive data.
- **`allPages`** (`boolean`, _optional_, default: `true`): Check all schematic pages.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_verify_connections`

**Scope:** Schematic RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Evaluates structured circuit assertions (`pin_connected`, `pin_on_net`, `same_node`, `path_exists`, `path_absent`, `pull_to_net`, `decoupled_to_net`) and returns `pass` | `fail` | `unknown` per check with node/net evidence.

**Parameters:**
- **`checks`** (`object[]`, **required**, `1`–`50` items): Discriminated union on `type`:
  - `pin_connected`: `{ type: "pin_connected", component, pin?, pinName?, id? }`
  - `pin_on_net`: `{ type: "pin_on_net", component, pin?, pinName?, net, id? }`
  - `same_node`: `{ type: "same_node", left: Endpoint, right: Endpoint, id? }`
  - `path_exists` / `path_absent`: `{ type, from: Endpoint, to: Endpoint, through?: PassiveConstraint, maxHops?, id? }`
  - `pull_to_net`: `{ type: "pull_to_net", signal: Endpoint, net, through: PassiveConstraint, maxHops?, id? }`
  - `decoupled_to_net`: `{ type: "decoupled_to_net", power: Endpoint, referenceNet, capacitorValue?, maxHops?, id? }`
  *(where `Endpoint` is `{ component, pin?, pinName? }` or `{ net }`, and `PassiveConstraint` is `{ kind?: "resistor" | "capacitor" | "inductor" | "diode" | "led" | "passive", component?, value? }`)*
- **`maxHops`** (`number`, _optional_, default: `4`, max: `20`): Maximum traversal hops for path checks.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive data.
- **`allPages`** (`boolean`, _optional_, default: `true`): Evaluate across all schematic pages.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

**Example:**

```json
{
  "checks": [
    { "id": "usb-gnd", "type": "pin_on_net", "component": "USB1", "pinName": "GND", "net": "GND" },
    {
      "id": "cc1-pulldown",
      "type": "pull_to_net",
      "signal": { "component": "USB1", "pinName": "CC1" },
      "net": "GND",
      "through": { "kind": "resistor", "value": "5.1k" }
    },
    {
      "id": "vbus-decoupling",
      "type": "decoupled_to_net",
      "power": { "net": "VBUS" },
      "referenceNet": "GND"
    }
  ]
}
```

---

## PCB Layout & DRC Rules

::: tip Active PCB Required
PCB and DRC tools require an active **PCB** document (`documentType: 3`). See [DRC Rule Editing](./drc-rules.md) for the full two-phase preview and confirmation workflow.
:::

### `easyeda_run_drc`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `60000` ms)

Executes the native EasyEDA Pro PCB Design Rule Check (DRC) against the active board and returns detailed violations, categorized counts, evidence, document target, execution metadata, and comparison with editor-side DRC state.

**Parameters:**
- **`strict`** (`boolean`, _optional_, default: `true`): Enforce strict DRC validation rules.
- **`severity`** (`"all" | "error" | "warning"`, _optional_, default: `"all"`): Filter reported violations by severity.
- **`rule`** (`string`, _optional_): Filter violations by rule code or name (e.g. `Clearance`, `ShortCircuit`, `UnroutedNet`, `TrackWidth`, `HoleSize`, `KeepoutViolation`).
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum detailed violation records returned.
- **`offset`** (`number`, _optional_, default: `0`): Where to start. When the result has `nextOffset`, repeat the call with it to read the next page.
- **`compareWithEditor`** (`boolean`, _optional_, default: `true`): Compare check results with editor-side live DRC error list when supported.
- **`target`** (`object`, _optional_): Asserts execution against the expected PCB document (`documentId`, `projectId`, `tabId`, etc.).
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

**Response Structure:**
- **`executionId`** (`string`): Unique identifier for this DRC run (`drc_<timestamp>_<id>`).
- **`executedAt`** (`string`): ISO timestamp when the check was performed.
- **`status`** (`"passed" | "violations_found"`): High-level check status.
- **`passed`** (`boolean`): True if zero DRC errors were found.
- **`violationsCount`** (`number`): Total violations detected before limit truncation.
- **`errorsCount`** (`number`): Total error-level violations.
- **`warningsCount`** (`number`): Total warning-level violations.
- **`violationsReturned`** (`number`): Count of violations returned in payload after filtering and limit.
- **`violations`** (`array`): Normalized violation objects with `id`, `rule`, `category`, `message`, `severity`, `primitiveIds`, `layer`, `nets`, `coordinates`, `evidence` (`actual`, `expected`, `difference`), and `raw`.
- **`summary`** (`object`): Categorized counts:
  - `byRule`: Counts per rule name.
  - `byCategory`: Counts per category (`Clearance`, `ShortCircuit`, `Unrouted`, `Geometry`, `Hole`, `Keepout`, `Silkscreen`, `Component`).
  - `bySeverity`: `{ error: number, warning: number }`.
  - `byLayer`: Counts per PCB layer.
  - `topViolatedRules`: Sorted list of most violated rules.
- **`editorComparison`** (`object`): Comparison against editor live error panel (`editorApiQueried`, `editorErrorCount`, `checkErrorCount`, `matched`, `ruleConfigName`, `note`).
- **`target`** (`object`): Document identity of the checked board (`documentId`, `projectId`, `title`, `fingerprint`).
- **`durationMs`** (`number`): Check execution time in milliseconds.
- **`errors`** (`array`): Retained for backward compatibility with earlier integrations.

---

### `easyeda_get_pcb_layers`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Returns the layer stackup configuration of the active EasyEDA Pro PCB, including layer names, IDs, types (signal, plane, mechanical, silkscreen), visibility, and copper thickness.

**Parameters:**
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_get_routing_status`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Analyzes the physical routing progress of the active PCB, calculating the completion percentage, total nets, routed nets, unrouted airwires (ratsnest), and optional track lengths per net.

**Parameters:**
- **`includeNetLengths`** (`boolean`, _optional_, default: `false`): Include calculated track length for each net in millimeters.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_list_pcb_components`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists normalized components placed on the active PCB layout with designator, footprint, placement layer, coordinates (`x`, `y` in `mil`; EasyEDA Pro native canvas unit, `1 mm ≈ 39.37 mil`), rotation angle, lock state, and side (`top` / `bottom`). Supports optional inclusion of pad summaries and custom properties.

**Parameters:**
- **`query`** (`string`, _optional_): Filter by designator, footprint, value, or primitive ID.
- **`layer`** (`"all" | "top" | "bottom"`, _optional_, default: `"all"`): Filter components by placement side.
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum components returned.
- **`includePads`** (`boolean`, _optional_, default: `false`): Include normalized pad details and pin counts for each component.
- **`includeProperties`** (`boolean`, _optional_, default: `false`): Include custom properties and component attributes.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive fields.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_pads`

**Scope:** PCB RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Inspects PCB pads across the board or for specific devices. Inspects pad number, assigned net, physical coordinates (`x`, `y`), layer, side (`top`, `bottom`, `multi`), shape, width, height, hole diameter, and through-hole classification. Can filter by component, net, layer, or pad number.

**Parameters:**
- **`component`** (`string`, _optional_): Filter pads by parent component designator (e.g., `"U1"`, `"C5"`) or primitive ID.
- **`net`** (`string`, _optional_): Filter pads by assigned net name (e.g., `"GND"`, `"VCC"`).
- **`layer`** (`"all" | "top" | "bottom" | "multi"`, _optional_, default: `"all"`): Filter by layer or multi-layer through-hole.
- **`padNumber`** (`string`, _optional_): Filter pads by specific pin/pad number (e.g., `"1"`, `"A1"`).
- **`includeComponentPads`** (`boolean`, _optional_, default: `true`): Include pads belonging to footprint devices.
- **`includeStandalonePads`** (`boolean`, _optional_, default: `true`): Include standalone / free canvas pads.
- **`limit`** (`number`, _optional_, default: `200`, max: `1000`): Maximum pads returned.
- **`offset`** (`number`, _optional_, default: `0`): Where to start. When the result has `nextOffset`, repeat the call with it to read the next page.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive fields.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_component`

**Scope:** PCB Mutation RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Stages a component transformation on the active PCB canvas without applying it directly. Supported actions are:
- `move`: Relocates a component using absolute `x`/`y` coordinates or relative `dx`/`dy` offsets (in `mil`, EasyEDA Pro native canvas units; `1 mm ≈ 39.37 mil`).
- `rotate`: Rotates a component using absolute `rotation` (degrees) or relative `dRotation` offset.
- `flip`: Flips a component between top and bottom board layers, or sets an explicit `layer` (`"top"` | `"bottom"`).
- `delete`: Deletes a footprint component from the PCB layout.

Returns `mutationId`, exact confirmation token `CONFIRM pcb:<action> <mutationId>`, and structured `preview` with `impact`, `before`, `requestedAfter`, and `changedKeys`. Previews expire after 5 minutes and require execution via `easyeda_confirmed_action`.

**Parameters:**
- **`action`** (`"move" | "rotate" | "flip" | "delete"`, **required**): The transformation or removal action to stage.
- **`component`** (`string`, **required**): Target component designator (e.g., `"R1"`, `"U2"`) or primitive ID.
- **`x`** (`number`, _optional_): Absolute target X coordinate (used with `move`).
- **`y`** (`number`, _optional_): Absolute target Y coordinate (used with `move`).
- **`dx`** (`number`, _optional_): Relative X offset delta (used with `move`).
- **`dy`** (`number`, _optional_): Relative Y offset delta (used with `move`).
- **`rotation`** (`number`, _optional_): Absolute angle in degrees `[0, 360)` (used with `rotate`).
- **`dRotation`** (`number`, _optional_): Relative rotation angle delta in degrees (used with `rotate`).
- **`layer`** (`"top" | "bottom" | string`, _optional_): Target layer or side (used with `flip`).
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_board_outline`

**Scope:** PCB RPC (`readOnlyHint: true`, `idempotentHint: false`, default timeout: `30000` ms)

Inspects the physical boundary profile of the active PCB on the board outline layer. Computes geometry metrics including bounding box (`minX`, `minY`, `maxX`, `maxY`, `width`, `height`), perimeter, estimated area, loop closure status (`isClosed`), segment count, and segment vectors.

**Parameters:**
- **`includeSegments`** (`boolean`, _optional_, default: `true`): Include individual segment primitives (lines, arcs).
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive payloads.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_board_outline`

**Scope:** PCB Mutation RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Stages creation, rectangular/polygonal sizing, clearing, or segment modification of the board outline on the active PCB without applying changes directly. Supported actions are:
- `set_rectangle`: Defines a rectangular board outline specified by origin `x`, `y`, `width`, and `height`.
- `set_polygon`: Defines an arbitrary closed polygonal board outline from an array of `points` (`[{ x, y }]`).
- `clear`: Deletes all existing board outline primitives from the active canvas.
- `modify_segment`: Updates coordinates or line width of a specific outline segment by `primitiveId`.

Returns `mutationId`, exact confirmation token `CONFIRM pcb:<action> <mutationId>`, and structured `preview` with `impact`, `before`, `requestedAfter`, and `changedKeys`. Previews expire after 5 minutes and require execution via `easyeda_confirmed_action`.

**Parameters:**
- **`action`** (`"set_rectangle" | "create" | "set_polygon" | "clear" | "modify_segment"`, _optional_, default: `"set_rectangle"`): Board outline mutation action to perform.
- **`x`** (`number`, _optional_, default: `0`): Origin X coordinate in mil (used with `set_rectangle` / `create`).
- **`y`** (`number`, _optional_, default: `0`): Origin Y coordinate in mil (used with `set_rectangle` / `create`).
- **`width`** (`number`, _optional_): Board width in mil (used with `set_rectangle` / `create`).
- **`height`** (`number`, _optional_): Board height in mil (used with `set_rectangle` / `create`).
- **`points`** (`array`, _optional_): Array of vertex objects `[{ x: number, y: number }]` (at least 3 vertices, used with `set_polygon`).
- **`lineWidth`** (`number`, _optional_, default: `10`): Line width of the outline in mil.
- **`clearExisting`** (`boolean`, _optional_, default: `true`): Whether to clear existing outline primitives before placing the new outline.
- **`primitiveId`** (`string`, _optional_): Target segment primitive ID (used with `modify_segment`).
- **`startX`** (`number`, _optional_): New start X coordinate in mil (used with `modify_segment`).
- **`startY`** (`number`, _optional_): New start Y coordinate in mil (used with `modify_segment`).
- **`endX`** (`number`, _optional_): New end X coordinate in mil (used with `modify_segment`).
- **`endY`** (`number`, _optional_): New end Y coordinate in mil (used with `modify_segment`).
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_routing`

**Scope:** PCB Mutation RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Prepares routing or destructive unrouting of copper tracks and vias on the active PCB canvas. Supported actions:
- `route`: Calculates the routes with the router of this server, without changing the board. The preview says which nets it connects, which stay open and what the spacing check found; the routes are drawn only after the confirmation, in one undo step.
- `autoroute`: Routes traces natively for specified nets or all unrouted nets, preserving or rebuilding existing routes.
- `unroute`: **Destructive operation** that clears and deletes routed tracks and vias for specified nets or across the entire board.

Returns `mutationId`, exact confirmation token `CONFIRM pcb:<action> <mutationId>`, and structured `preview` with baseline routing metrics, target scope, and expected changes. Previews expire after 5 minutes and require execution via `easyeda_confirmed_action`.

**The router of `route`.** It uses the board's own rules: spacing (also of nets with a rule of their own), hole distance, track width per net and via size. It works on 1, 2 or more signal layers, avoids keepouts, cut-outs and the board edge, moves its own routes out of the way when a net has no free path, and connects nets with a copper zone through a via next to each pad. Existing routes stay where they are unless `keepExistingRoutes` is false, which replaces the unlocked ones of the chosen nets in the same step. It takes up to about 40 seconds. Limits: it does not match lengths or route differential pairs side by side (the preview names those nets), and it does not know about current, return paths or noise. Route such nets first by hand or with `netWidths`, then let it do the rest. Rebuild the copper zones and run the DRC afterwards.

On EasyEDA Pro 4.1.79 and later, `autoroute` runs in the background. `easyeda_confirmed_action` answers with status `running` as soon as the job starts. Poll `easyeda_get_mutation_result` for `progress` (0 to 100) until the status is `applied`, `failed` or `canceled`, and use `easyeda_cancel_mutation` to stop it. The editor shows temporary tracks while it works; they stay only if the job completes. Until then other changes are refused with `mutation_busy`, and the PCB should stay the open document. Opening another one does not stop the job, but its progress cannot be read: `progress.state` is `waiting_for_pcb` until you go back. `applied` does not mean fully routed: read `completionPercent` and `unroutedNetNames`. Older versions wait for the autorouter and answer `unknown` after 45 s. The autorouter needs a closed board outline, and a larger board can take many minutes.

**Parameters:**
- **`action`** (`"route" | "autoroute" | "unroute"`, **required**): The routing operation to stage.
- **`nets`** (`string[]`, _optional_): Explicit list of net names to route or unroute (e.g. `["GND", "VCC"]`). If omitted, targets all nets.
- **`ignoreNets`** (`string[]`, _optional_): List of net names to exclude from autorouting.
- **`keepExistingRoutes`** (`boolean`, _optional_, default: `true`): Whether to preserve existing tracks during autorouting.
- **`layers`** (`number[]`, _optional_): `route` only. Layer ids to use: 1 top, 2 bottom, 15 and up for inner layers. Default: every signal layer; planes are never used for tracks.
- **`netWidths`** (`object`, _optional_): `route` only. Track width in mil per net, such as `{"VIN": 60}`. Where it does not fit, the net gets a thinner track and the preview says so.
- **`optimization`** (`"completion" | "speed" | "ultra_fast"`, _optional_): What the autorouter aims for; EasyEDA Pro uses `completion` by default. `ultra_fast` needs 4.1.106 or later, always routes every net, and refuses `nets` and `ignoreNets`.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_layout`

**Scope:** PCB Mutation RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Prepares the placement of the parts of the active PCB. Supported actions:
- `arrange`: Calculates the positions with the placer of this server. It shortens the connections, leaves no overlaps, keeps parts away from the board edge, cut-outs and areas without components, puts bypass capacitors next to supply pins, and keeps every part on its side of the board. The preview lists the new positions and the estimated wire length before and after. It takes up to about 20 seconds.
- `autolayout`: Runs the native auto-layout of EasyEDA Pro on the whole board.

`arrange` only knows connections and sizes. Put connectors, switches, antennas and hot or noisy parts where they belong first, name them in `keep`, and check the result. Existing tracks do not follow the parts.

Returns `mutationId`, an exact confirmation token, and structured `preview`. Previews expire after 5 minutes and require execution via `easyeda_confirmed_action`.

**Parameters:**
- **`action`** (`"arrange" | "autolayout"`, _optional_, default: `"autolayout"`): The layout operation to stage.
- **`components`** (`string[]`, _optional_): `arrange` only. Designators of the parts to move (e.g. `["U1", "R1"]`). Default: all unlocked parts. EasyEDA Pro always arranges the whole board, so `autolayout` refuses it.
- **`keep`** (`string[]`, _optional_): `arrange` only. Designators of the parts that stay where they are.
- **`spacing`** (`number`, _optional_, default: `20`): `arrange` only. Distance between parts in mil.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_tracks`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists and inspects copper tracks and traces on the active PCB layout with net, layer, geometry coordinates (`startX`, `startY`, `endX`, `endY` in `mil`; `1 mm ≈ 39.37 mil`), line width (`mil`), lock state, and calculated Euclidean length (`mil`).

**Parameters:**
- **`net`** (`string`, _optional_): Filter tracks by connected electrical net name (e.g. `"GND"`, `"VCC"`).
- **`layer`** (`string | number`, _optional_): Filter tracks by placement layer name or ID (e.g. `1`, `"TopLayer"`, `2`, `"BottomLayer"`).
- **`primitiveId`** (`string`, _optional_): Query a single track by its primitive ID.
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum number of tracks to return.
- **`offset`** (`number`, _optional_, default: `0`): Where to start. When the result has `nextOffset`, repeat the call with it to read the next page.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_vias`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists and inspects vias on the active PCB layout with net, center coordinates (`x`, `y` in `mil`; `1 mm ≈ 39.37 mil`), outer diameter (`mil`), drill hole diameter (`mil`), start/end layer connection, and lock state.

**Parameters:**
- **`net`** (`string`, _optional_): Filter vias by connected electrical net name (e.g. `"GND"`, `"VCC"`).
- **`primitiveId`** (`string`, _optional_): Query a single via by its primitive ID.
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum number of vias to return.
- **`offset`** (`number`, _optional_, default: `0`): Where to start. When the result has `nextOffset`, repeat the call with it to read the next page.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_track_via`

**Scope:** PCB Mutation RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Stages creating, modifying, or destructively deleting copper tracks and vias on the active PCB layout with safety preview, before-state snapshot, and exact confirmation phrase. Does not modify the PCB until confirmed.

The editor can cut a track in pieces or join it with an old one. The result lists the tracks that are on the board afterwards in `primitiveIds`.

Returns `mutationId`, exact confirmation token `CONFIRM pcb:<track|via>:<create|modify|delete> <mutationId>`, and structured `preview`. Previews expire after 5 minutes and require execution via `easyeda_confirmed_action` with `action="mutation"`.

**Parameters:**
- **`entity`** (`"track" | "via"`, **required**): Entity type to mutate.
- **`action`** (`"create" | "modify" | "delete"`, **required**): Operation to stage.
- **`trackId`** (`string`, _optional_): Primitive ID of track to modify or delete.
- **`viaId`** (`string`, _optional_): Primitive ID of via to modify or delete.
- **`net`** (`string`, _optional_): Net name for created track or via (e.g. `"GND"`, `"VCC"`).
- **`layer`** (`string | number`, _optional_, default: `1`): Placement layer for created track.
- **`startX`** (`number`, _optional_): Start X coordinate in `mil` (EasyEDA Pro native canvas unit; `1 mm ≈ 39.37 mil`, for track creation).
- **`startY`** (`number`, _optional_): Start Y coordinate in `mil` (for track creation).
- **`endX`** (`number`, _optional_): End X coordinate in `mil` (for track creation).
- **`endY`** (`number`, _optional_): End Y coordinate in `mil` (for track creation).
- **`lineWidth`** (`number`, _optional_, default: `10`): Track line width in `mil` (`10 mil ≈ 0.254 mm`).
- **`x`** (`number`, _optional_): Center X coordinate in `mil` (for via creation).
- **`y`** (`number`, _optional_): Center Y coordinate in `mil` (for via creation).
- **`diameter`** (`number`, _optional_, default: `24`): Outer diameter in `mil` (`24 mil ≈ 0.61 mm`; must be greater than `holeDiameter`).
- **`holeDiameter`** (`number`, _optional_, default: `12`): Drill hole diameter in `mil` (`12 mil ≈ 0.305 mm`).
- **`properties`** (`object`, _optional_): Dictionary of properties to modify on existing track or via.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_highlight_net`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Interactively highlights a specified net on the EasyEDA Pro PCB canvas via `eda.pcb_Net.highlightNet()`, or clears all highlights with `clear: true`.

**Parameters:**
- **`net`** (`string`, _optional_): Net name to highlight (e.g., `"GND"`, `"VCC_5V"`).
- **`clear`** (`boolean`, _optional_, default: `false`): When `true`, unhighlights all nets.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_get_copper_zones`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists and inspects copper zones (copper pours and flood fills) on the active PCB layout with net, layer, clearance spacing, fill type (`solid`, `grid`, `none`), poured status, polygon vertices, and calculated bounding box.

**Parameters:**
- **`net`** (`string`, _optional_): Filter copper zones by connected electrical net name (e.g. `"GND"`, `"VCC"`).
- **`layer`** (`string | number`, _optional_): Filter zones by placement layer (e.g. `1`, `"TopLayer"`, `2`, `"BottomLayer"`).
- **`primitiveId`** (`string`, _optional_): Query a single copper zone by its primitive ID.
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum number of copper zones to return.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_keepouts`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists and inspects keepout areas on the active PCB layout with layer, restriction type (`all`, `track`, `via`, `copper`, etc.), polygon vertices, and calculated bounding box.

**Parameters:**
- **`layer`** (`string | number`, _optional_): Filter keepouts by layer (e.g. `1`, `2`, or `"AllLayers"`).
- **`primitiveId`** (`string`, _optional_): Query a single keepout area by its primitive ID.
- **`limit`** (`number`, _optional_, default: `100`, max: `500`): Maximum number of keepouts to return.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_copper_keepout`

**Scope:** PCB Mutation RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Stages creating, modifying, deleting, or recalculating/rebuilding copper zones and keepouts on the active PCB layout with safety preview, before-state snapshot, and exact confirmation phrase. Does not modify the PCB until confirmed.

Supports:
- **`create`**: Adds copper zones or keepout regions using either explicit polygon `points` array or bounding rectangle shortcut (`x`, `y`, `width`, `height`).
- **`modify`**: Modifies net, layer, clearance, fillType, or boundary points of existing zones/keepouts.
- **`delete`**: Removes copper zones or keepouts with readback verification.
- **`rebuild`**: Triggers full copper pour recalculation across all zones or a specific copper zone.

Returns `mutationId`, exact confirmation token `CONFIRM pcb:<action> <mutationId>`, and structured `preview`. Previews expire after 5 minutes and require execution via `easyeda_confirmed_action` with `action="mutation"`.

**Parameters:**
- **`entity`** (`"copperZone" | "keepout"`, **required**): Entity type to mutate.
- **`action`** (`"create" | "modify" | "delete" | "rebuild"`, **required**): Operation to stage.
- **`zoneId`** (`string`, _optional_): Primitive ID of copper zone to modify, delete, or rebuild.
- **`keepoutId`** (`string`, _optional_): Primitive ID of keepout to modify or delete.
- **`net`** (`string`, _optional_): Net name for copper zone creation (e.g. `"GND"`, `"VCC"`).
- **`layer`** (`string | number`, _optional_, default: `1`): Placement layer (e.g. `1`, `"TopLayer"`, or `"AllLayers"` for keepouts).
- **`points`** (`array`, _optional_): Array of boundary vertex coordinates (`[{ x, y }]` in mil). Minimum 3 vertices.
- **`x`** (`number`, _optional_): Left edge of a rectangular area, in mil.
- **`y`** (`number`, _optional_): Lower edge of a rectangular area, in mil. Y grows upwards, so for a rectangle given by its top left corner pass `y - height`.
- **`width`** (`number`, _optional_): Shortcut width in mil for rectangular area.
- **`height`** (`number`, _optional_): Shortcut height in mil for rectangular area.
- **`clearance`** (`number`, _optional_): Clearance spacing / isolation rule in mm (for copper zones).
- **`fillType`** (`string`, _optional_, default: `"solid"`): Fill style for copper zones (`"solid"`, `"grid"`, or `"none"`).
- **`keepoutType`** (`string`, _optional_, default: `"all"`): Keepout restriction type (`"all"`, `"track"`, `"via"`, `"copper"`).
- **`properties`** (`object`, _optional_): Dictionary of properties to modify on existing copper zone or keepout.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_airwires`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Inspects unrouted ratsnest airwire lines on the active PCB layout with endpoints, coordinates, Euclidean and Manhattan lengths, and transparent method/tolerance metadata.

Supports native EasyEDA Pro ratsnest line primitives with seamless fallback to topological Minimum Spanning Tree (MST) based on pad center Euclidean distances.

**Parameters:**
- **`net`** (`string`, _optional_): Filter airwires by connected electrical net name (e.g. `"GND"`, `"VCC"`).
- **`limit`** (`number`, _optional_, default: `200`, max: `500`): Maximum number of airwire lines to return.
- **`padSnapTolerance`** (`number`, _optional_, default: `0.1`): Snap distance tolerance in mm.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_placement_report`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Generates a comprehensive component placement report including density, component bounding boxes, layer distribution, and collision/clearance warnings.

Identifies unplaced components (missing coordinates or positioned outside board outline boundaries), calculates board packing density percentage, and performs pairwise bounding box intersection checks.

**Parameters:**
- **`collisionTolerance`** (`number`, _optional_, default: `0.2`): Clearance margin in mm below which tight spacing or potential collision warnings are flagged.
- **`boardMarginTolerance`** (`number`, _optional_, default: `1.0`): Margin in mm beyond board outline before considering a component placed outside boundaries.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_net_report`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Generates detailed physical metrics for nets across the active PCB (pad counts, track segment counts, routed track length in mm, via count, copper flood zone coverage, and routing completion percentage).

Categorizes nets automatically into power, ground, and signal rails, and reports overall board-wide routing completion statistics.

**Parameters:**
- **`net`** (`string`, _optional_): Filter by specific net name.
- **`category`** (`"all" | "power" | "ground" | "signal"`, _optional_): Filter nets by electrical category.
- **`status`** (`"all" | "routed" | "partially_routed" | "unrouted"`, _optional_): Filter nets by physical routing status.
- **`limit`** (`number`, _optional_, default: `200`, max: `500`): Maximum number of net records to return.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_net_classes`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists net classes and their member net assignments along with routing constraints (trace width, clearance, via outer diameter, and via drill hole diameter).

Queries native `eda.pcb_NetClass` with seamless fallback to DRC net rules (`eda.pcb_Drc.getNetRules`).

**Parameters:**
- **`name`** (`string`, _optional_): Query a single net class by name.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_differential_pairs`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists differential pairs with positive and negative net assignments, target impedance, trace width, gap, actual routed track lengths, and skew tolerance compliance.

Queries native `eda.pcb_DifferentialPair` with automatic fallback to heuristic net pair discovery (`_P`/`_N`, `_DP`/`_DM`, `_POS`/`_NEG`, `+`/`-`) based on actual board tracks.

**Parameters:**
- **`name`** (`string`, _optional_): Filter by specific differential pair name.
- **`toleranceMm`** (`number`, _optional_, default: `0.15`): Length matching skew tolerance in mm.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_length_groups`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Lists equal length matching groups with member net lengths, reference length, max skew, and tolerance compliance.

Queries native `eda.pcb_LengthGroup` / `eda.pcb_EqualLengthGroup` and measures physical track lengths for all member nets.

**Parameters:**
- **`name`** (`string`, _optional_): Filter by specific length group name.
- **`toleranceMm`** (`number`, _optional_, default: `0.5`): Length matching skew tolerance in mm.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Asserts execution against the expected active PCB document.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_net_constraint`

**Scope:** PCB Mutation RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Stages creating, modifying, or deleting net classes, differential pairs, or equal length groups on the active PCB layout with safety preview, API capability check, and exact confirmation phrase. Does not modify the PCB until confirmed.

Guarantees API-conditioned safety: execution verifies the presence of native APIs (`pcb_NetClass`, `pcb_DifferentialPair`, `pcb_LengthGroup`) before proceeding, preventing false success assertions when native features are not exposed.

Returns `mutationId`, exact confirmation token `CONFIRM pcb:<action> <mutationId>`, and structured `preview`. Previews expire after 5 minutes and require execution via `easyeda_confirmed_action` with `action="mutation"`.

**Parameters:**
- **`entity`** (`"netClass" | "differentialPair" | "lengthGroup"`, **required**): Entity type to mutate.
- **`action`** (`"create" | "modify" | "delete"`, **required**): Operation to stage.
- **`name`** (`string`, **required**): Name of the net class, differential pair, or length group.
- **`nets`** (`array`, _optional_): Member net names (for `netClass` or `lengthGroup`).
- **`positiveNet`** (`string`, _optional_): Positive net name (for `differentialPair`).
- **`negativeNet`** (`string`, _optional_): Negative net name (for `differentialPair`).
- **`targetImpedance`** (`number`, _optional_): Target differential impedance in Ohms (e.g. `90`, `100`).
- **`traceWidth`** (`number`, _optional_): Trace width in mm.
- **`differentialGap`** (`number`, _optional_): Differential pair spacing/gap in mm.
- **`clearance`** (`number`, _optional_): Isolation clearance spacing in mm (for `netClass`).
- **`viaDiameter`** (`number`, _optional_): Via outer diameter in mm (for `netClass`).
- **`viaHoleDiameter`** (`number`, _optional_): Via drill hole diameter in mm (for `netClass`).
- **`toleranceMm`** (`number`, _optional_): Skew matching tolerance in mm.
- **`targetLengthMm`** (`number`, _optional_): Target length in mm for length group.
- **`properties`** (`object`, _optional_): Dictionary of properties to modify on existing constraint.
- **`target`** (`object`, _optional_): Expected document target specification to assert against active canvas.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_3d_inspection`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Inspects 3D component models, computes the complete vertical board envelope (substrate thickness, max component height on Top layer, max component depth on Bottom layer, and total required enclosure height), identifies missing STEP/OBJ 3D models with mechanical criticality ranking (`HIGH`, `MEDIUM`, `LOW`), checks component height violations against `maxHeightMm`, and performs 3D spatial collision / interference checking between components.

**Parameters:**
- **`maxHeightMm`** (`number`, _optional_): Maximum allowed component vertical height in mm. Flags any component exceeding this value.
- **`enclosureHeightMm`** (`number`, _optional_): Available internal enclosure clearance in mm to evaluate `FIT`, `TIGHT`, or `EXCEEDED` status.
- **`checkInterference`** (`boolean`, _optional_, default: `true`): Whether to check pairwise 3D bounding box spatial collisions between components.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_pcb_3d_view`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Retrieves 3D camera angles and orientation metadata (`pitch`, `yaw`, `roll`, `distanceMm`), rendering layer visibility status, STEP/OBJ 3D export support, and editor shortcut guidance (`Alt+3`) to access the native 3D WebGL viewport in EasyEDA Pro.

**Parameters:**
- **`viewAngle`** (`"top" | "bottom" | "isometric_ne" | "isometric_sw" | "front" | "side"`, _optional_, default: `"isometric_ne"`): Camera orientation preset.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_external_import`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Validates and stages external layout or routing geometries into a safe 2-phase mutation without modifying the active PCB until explicitly confirmed. Supports Specctra SES routing sessions (FreeRouting / Cadence), EasyEDA router JSON, EasyEDA layout JSON, and AutoCAD DXF 2D outlines and lines. Generates a strict confirmation token (`CONFIRM pcb:import_external <mutationId>`), geometry impact summary, and rollback information.

**Parameters:**
- **`format`** (`"specctra_ses" | "easyeda_router_json" | "easyeda_layout_json" | "dxf"`, **required**): External format to parse and import.
- **`content`** (`string`, _optional_): Inline file or text content.
- **`filePath`** (`string`, _optional_): Local filesystem path to the external file.
- **`targetLayer`** (`number | string`, _optional_): Target layer ID or name (e.g., `11` or `"Border"` for DXF outlines).
- **`defaultNet`** (`string`, _optional_): Default net name for unassigned routes.
- **`layerMapping`** (`object`, _optional_): Dictionary mapping external layer identifiers to EasyEDA layer IDs.
- **`netMapping`** (`object`, _optional_): Dictionary mapping external net names to project net names.
- **`unit`** (`"mm" | "mil" | "inch"`, _optional_): Unit of the JSON or DXF coordinates. Default: mm, or the unit the DXF declares. Specctra files declare their own.
- **`replaceExistingRoutes`** (`boolean`, _optional_, default: `false`): Specctra SES only. Also deletes the other unlocked tracks, arcs and vias of the nets in the file, in the same undo step. Use it when the board already had routes when it was exported, because a router can move them. Locked routes stay.
- **`dryRunOnly`** (`boolean`, _optional_, default: `false`): When `true`, validates syntax and returns parsed geometry preview without staging a mutation.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

**Routing with an external autorouter:**
1. Export the board with `easyeda_export_eda_interop`, `format: "dsn"` and a `destinationPath` folder. EasyEDA Pro accepts only folders it is allowed to write to, such as Documents and Downloads.
2. Route the `.dsn` file in a Specctra router such as Freerouting, and save the session as `.ses`. The MCP server does not run the router.
3. Call this tool with `format: "specctra_ses"`, `filePath` and `dryRunOnly: true` to check what would be imported.
4. Call it again without `dryRunOnly` and confirm the import. If the board has copper zones, rebuild them. Then run `easyeda_run_drc`.

EasyEDA Pro writes a smaller clearance in the net classes of the DSN than the board asks for. The export raises it to the largest routing clearance of the rule of each net, and reports how many nets changed in `clearancesRaised`. A `.dsn` exported from the editor menu does not have this correction.

The DSN has its own origin, so the import uses the parts in the `.ses` to put the routes in place. It refuses the file with `placement_mismatch` when parts were moved after the export, and with `unknown_layer` when a layer needs `layerMapping`. Routes that are already on the board, and pieces that the file repeats, are not drawn again. The preview has a `check` with the spacing violations, open nets and loose copper that the import would leave. The `.ses` does not carry the hole size of a via, so the hole is half of its diameter. The import is one undo step. Tracks are joined and cut before they are drawn, where the editor would do it, so their number can differ from the file.

---

### `easyeda_get_pcb_stackup`

**Scope:** PCB RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `15000` ms)

Returns the physical layer stack of the active PCB: copper and dielectric thickness, material, dielectric constant and number of copper layers.

**Parameters:**
- **`includeAllConfigurations`** (`boolean`, _optional_, default: `false`): Also list the saved stack configurations.
- **`timeoutMs`** (`number`, _optional_, default: `15000`): RPC timeout in ms.

---

### `easyeda_run_pcb_dfm`

**Scope:** PCB RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `60000` ms)

Runs the native Design for Manufacturing check of EasyEDA Pro 4.1.93 or newer. Many builds do not have it enabled. The result then has `available: false` and the reason, which does not mean that the board passed.

**Parameters:**
- **`rules`** (`string[]`, _optional_): Only these rules.
- **`includeRules`** (`boolean`, _optional_, default: `true`): Return the list of rules.
- **`rulesOnly`** (`boolean`, _optional_, default: `false`): List the rules without running the check.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_get_pcb_annotations`

**Scope:** PCB RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Lists texts, dimensions, solid fills and images of the active PCB, and the designator texts of the parts when asked.

**Parameters:**
- **`layer`** (`number | string`, _optional_): Only this layer.
- **`net`** (`string`, _optional_): Only this net.
- **`includeStrings`**, **`includeDimensions`**, **`includeFills`**, **`includeImages`** (`boolean`, _optional_, default: `true`): What to list.
- **`includeComponentTexts`** (`boolean`, _optional_, default: `false`): List the texts of the parts with position, rotation, size and bounds. Change them with `modifyComponentText` in `easyeda_prepare_pcb_batch`.
- **`component`** (`string`, _optional_): Only the texts of this part.
- **`textKey`** (`string`, _optional_): Attribute to list. `Designator` unless given.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw primitive data.
- **`limit`** (`number`, _optional_, default: `200`, max: `1000`): Maximum items of each kind.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_layer`

**Scope:** PCB Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages a change to the layers of the active PCB. Nothing changes until it is confirmed with `easyeda_confirmed_action` (`action: "mutation"`).

**Parameters:**
- **`subAction`** (`"set_copper_layers" | "set_visible" | "set_invisible" | "lock" | "unlock" | "add_custom_layer" | "remove_custom_layer" | "modify_layer"`, **required**): Change to stage.
- **`numberOfCopperLayers`** (`number`, _optional_): For `set_copper_layers`, from 1 to 32.
- **`layer`** (`number | string`, _optional_): One layer.
- **`layers`** (`array`, _optional_): Several layers, for showing, hiding, locking and unlocking.
- **`properties`** (`object`, _optional_): Fields for `modify_layer`. EasyEDA Pro only lets inner and custom layers be renamed or change type.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_annotation`

**Scope:** PCB Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages creating, changing or deleting texts, dimensions, solid fills, arcs and lines on the active PCB. Coordinates are in mil. Nothing changes until it is confirmed with `easyeda_confirmed_action` (`action: "mutation"`).

**Parameters:**
- **`action`** (`string`, **required**): `create`, `modify` or `delete` followed by `String`, `Dimension`, `Fill`, `Arc` or `Line`, such as `createString`.
- **`primitiveId`** (`string`, _optional_): Required for every `modify` and `delete` action.
- **`layer`** (`number | string`, _optional_): Top copper for a new fill or arc, and top silkscreen for the rest, unless given.
- **`text`**, **`x`**, **`y`** (_optional_): Required for `createString`.
- **`fontName`**, **`fontSize`**, **`rotation`** (_optional_): Style of a text.
- **`lineWidth`** (`number`, _optional_): Line width. Refused for fills, because EasyEDA Pro ignores it.
- **`dimensionType`** (`string`, _optional_): `length`, `radius` or `angle`. Required for `createDimension`, together with `coordinates`.
- **`coordinates`** (`number[]`, _optional_): Points of a dimension.
- **`startX`**, **`startY`**, **`endX`**, **`endY`** (`number`, _optional_): Required for a new arc or line.
- **`arcAngle`** (`number`, _optional_): Required for `createArc`.
- **`polygon`** (`array`, _optional_): Outline of a fill, in the form the EasyEDA Pro editor uses. Required for `createFill`.
- **`net`** (`string`, _optional_): Net of a fill, arc or line on copper.
- **`primitiveLock`** (`boolean`, _optional_): Lock the item.
- **`properties`** (`object`, _optional_): Fields to change with a `modify` action, as an alternative to the ones above.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_pcb_pad`

**Scope:** PCB Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages creating, changing or deleting a pad that belongs to no part, such as a mounting hole, test point or fiducial. Coordinates are in mil. Nothing changes until it is confirmed with `easyeda_confirmed_action` (`action: "mutation"`).

**Parameters:**
- **`action`** (`"createPad" | "modifyPad" | "deletePad"`, **required**): Operation to stage.
- **`primitiveId`** (`string`, _optional_): Required for `modifyPad` and `deletePad`.
- **`x`**, **`y`** (`number`, _optional_): Position. Required for `createPad`.
- **`layer`** (`number | string`, _optional_): Layer of the pad. `12` (all layers) unless given.
- **`padNumber`** (`string`, _optional_): Number of the pad. `1` unless given.
- **`padShape`** (`array`, _optional_): Shape, in the form the EasyEDA Pro editor uses.
- **`hole`** (`array`, _optional_): Hole, such as `["ROUND", 126]` with the diameter in mil.
- **`rotation`** (`number`, _optional_): Angle in degrees.
- **`net`** (`string`, _optional_): Net of the pad.
- **`properties`** (`object`, _optional_): Fields to change with `modifyPad`, as an alternative to the ones above.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_drc_rules`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Reads native PCB design rules from `eda.pcb_Drc` along with active PCB target identity (`projectId`, `documentId`, `tabId`) and per-method capabilities.

**Parameters:**
- **`scope`** (`"current" | "configurations" | "netRules" | "netByNetRules" | "regionRules"`, _optional_, default: `"current"`): Rule table or configuration scope to read.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_prepare_drc_edit`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Stages a typed DRC rule operation in extension memory without modifying the PCB. Returns `editId` (UUID), `confirmation` (`CONFIRM editDrcRules <editId>`), `target`, and `preview` (`before`, `requestedAfter`, `changedKeys`, `scope`, `impact`). Previews expire after 15 minutes.

**Parameters:**
- **`operation`** (`object`, **required**): Discriminated union on `type`:
  - `{ type: "createConfiguration", configurationName: string, config: object }`
  - `{ type: "updateCurrentConfiguration", config: object }`
  - `{ type: "replaceNetRules", rules: object[] }`
  - `{ type: "replaceNetByNetRules", rules: object }`
  - `{ type: "replaceRegionRules", rules: object[] }`
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_get_drc_edit_result`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Queries the in-memory status (`prepared` | `running` | `applied` | `failed` | `unknown` | `invalidated` | `expired`) of a prepared DRC edit. Use this after a timeout or disconnection instead of re-sending the edit.

**Parameters:**
- **`editId`** (`string`, **required**, UUID): The `editId` returned by `easyeda_prepare_drc_edit`.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

## Navigation & Exports

### `easyeda_navigate_component`

**Scope:** Editor RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Focuses and highlights a component in the active EasyEDA Pro schematic or PCB view.

**Parameters:**
- **`query`** (`string`, **required**): Component designator or search query (e.g., `"USB1"`).
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_navigate_region`

**Scope:** Editor RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Pans or zooms the active EasyEDA Pro editor to a point (`x`, `y`) or bounding box (`left`, `top`, `right`, `bottom`).

**Parameters:**
- **`x`**, **`y`**, **`left`**, **`top`**, **`right`**, **`bottom`** (`number`, _optional_): Target coordinates in editor units.
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_zoom_board`

**Scope:** PCB RPC (`readOnlyHint: true`, default timeout: `10000` ms)

Zooms the active PCB editor to fit the board outline.

**Parameters:**
- **`timeoutMs`** (`number`, _optional_, default: `10000`): RPC timeout in ms.

---

### `easyeda_export_cpl`

**Scope:** PCB Manufacture RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Exports the component Pick and Place (CPL / Centroid) coordinate file from the active PCB for automated SMT assembly (standard JLCPCB format).

**Parameters:**
- **`fileName`** (`string`, _optional_): Custom output filename without extension.
- **`format`** (`"csv" | "xlsx" | "txt"`, _optional_, default: `"csv"`): File format for the pick and place report.
- **`unit`** (`"mm" | "mil"`, _optional_, default: `"mm"`): Coordinate unit for component positions.
- **`destinationPath`** (`string`, _optional_): Folder to save into without a dialog. EasyEDA Pro allows folders such as Documents and Downloads and refuses others. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_export_bom`

**Scope:** Manufacture RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Exports a Bill of Materials (BOM) from the active project.

**Parameters:**
- **`format`** (`"csv" | "xlsx" | "json"`, _optional_, default: `"csv"`): Output BOM format.
- **`scope`** (`"pcb" | "schematic" | "auto"`, _optional_, default: `"auto"`): Source document scope.
- **`fileName`** (`string`, _optional_): Custom output filename.
- **`destinationPath`** (`string`, _optional_): Folder to save to without a dialog. EasyEDA Pro accepts only folders it is allowed to write to, such as Documents and Downloads. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_export_netlist`

**Scope:** Manufacture RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Exports a netlist from the active schematic or PCB.

**Parameters:**
- **`scope`** (`"pcb" | "schematic" | "auto"`, _optional_, default: `"auto"`): Source document scope.
- **`fileName`** (`string`, _optional_): Custom output filename.
- **`destinationPath`** (`string`, _optional_): Folder to save to without a dialog. EasyEDA Pro accepts only folders it is allowed to write to, such as Documents and Downloads. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_export_gerber`

**Scope:** PCB Manufacture RPC (`readOnlyHint: true`, default timeout: `60000` ms)

Exports Gerber fabrication files from the active PCB.

**Parameters:**
- **`fileName`** (`string`, _optional_): Custom output archive filename.
- **`layers`** (`number[]`, _optional_): Export only these layer IDs, e.g. `[1, 3, 11]` for top copper, top silkscreen and board outline. Default: every layer in use.
- **`destinationPath`** (`string`, _optional_): Folder to save to without a dialog. EasyEDA Pro accepts only folders it is allowed to write to, such as Documents and Downloads. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_export_pdf`

**Scope:** Manufacture RPC (`readOnlyHint: true`, default timeout: `60000` ms)

Exports a PDF of the active schematic or PCB document. To see one PCB layer at a time, use `pcbOutput: "zip_per_layer"`. To choose layers, use `layers` in [`easyeda_export_gerber`](#easyeda_export_gerber).

**Parameters:**
- **`pcbOutput`** (`"single_file" | "zip_per_layer" | "zip_per_drawing"`, _optional_): PCB only. One PDF, a ZIP with one PDF for each layer of the assembly and drill drawings (copper, silkscreen, outline, holes), or a ZIP with one PDF for each drawing.
- **`pcbPages`** (`("designators" | "bom")[]`, _optional_): PCB only. Extra pages to keep. Default: both. An empty list keeps none. EasyEDA Pro 4.1.128 always includes the assembly and drill drawings.
- **`scope`** (`"pcb" | "schematic" | "auto"`, _optional_, default: `"auto"`): Source document scope.
- **`fileName`** (`string`, _optional_): Custom output filename.
- **`destinationPath`** (`string`, _optional_): Folder to save to without a dialog. EasyEDA Pro accepts only folders it is allowed to write to, such as Documents and Downloads. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_export_image`

**Scope:** Visual Export RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Exports a high-resolution visual rendering or vector graphic (PNG, SVG, JPG) of the active schematic sheet or PCB layer stack with transparent background, resolution scaling (DPI), theme selection, and layer visibility options.

**Parameters:**
- **`fileName`** (`string`, _optional_): Custom output filename without extension.
- **`format`** (`"png" | "svg" | "jpg"`, _optional_, default: `"png"`): Image export format.
- **`scope`** (`"pcb" | "schematic" | "auto"`, _optional_, default: `"auto"`): Source document scope.
- **`theme`** (`"light" | "dark" | "default"`, _optional_, default: `"default"`): Visual color theme for rendering.
- **`transparentBackground`** (`boolean`, _optional_, default: `false`): Render with transparent canvas background.
- **`dpi`** (`integer`, _optional_, default: `300`): EasyEDA Pro 4.1 ignores it.
- **`width`** (`integer`, _optional_, max `4096`): Schematic PNG only. Exports the sheets at this width in pixels, instead of the visible canvas. Several sheets come as a ZIP.
- **`layers`** (`string[]`, _optional_): Specific PCB layers to include (e.g., `["TopLayer", "TopSilkLayer"]`).
- **`destinationPath`** (`string`, _optional_): Target destination directory or output file path.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_export_3d_model`

**Scope:** PCB 3D CAD RPC (`readOnlyHint: true`, default timeout: `60000` ms)

Exports 3D mechanical CAD geometry (STEP, OBJ, STL, WRL) of the board and mounted component bodies for MCAD integration, 3D printing, and thermal/clearance analysis.

**Parameters:**
- **`fileName`** (`string`, _optional_): Custom output filename without extension.
- **`format`** (`"step" | "obj" | "stl" | "wrl"`, _optional_, default: `"step"`): 3D CAD geometry format.
- **`includeComponents3D`** (`boolean`, _optional_, default: `true`): Include 3D component body models.
- **`includeCopper`** (`boolean`, _optional_, default: `true`): Include copper layers in 3D geometry.
- **`includeSilkscreen`** (`boolean`, _optional_, default: `true`): Include silkscreen legends in 3D geometry.
- **`quality`** (`"low" | "medium" | "high"`, _optional_, default: `"high"`): Mesh tessellation and model quality.
- **`destinationPath`** (`string`, _optional_): Target destination directory or output file path.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_export_project_archive`

**Scope:** Project Package RPC (`readOnlyHint: true`, default timeout: `60000` ms)

Exports the entire EasyEDA Pro project archive (`.epro`, `.zip`, `.json`) containing all schematic sheets, PCB layout, layer configurations, netlists, and project metadata with integrity validation and document tree manifest inspection.

**Parameters:**
- **`fileName`** (`string`, _optional_): Custom output filename without extension.
- **`format`** (`"epro" | "zip" | "json"`, _optional_, default: `"epro"`): Archive bundle format.
- **`includeLibraries`** (`boolean`, _optional_, default: `true`): Bundle custom library symbols and footprints.
- **`includeHistory`** (`boolean`, _optional_, default: `false`): Include revision and change history.
- **`destinationPath`** (`string`, _optional_): Target destination directory or output file path.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_export_dxf`

**Scope:** 2D CAD Manufacture RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Exports 2D CAD DXF drawings of PCB outlines, copper traces, drilling holes, or schematic drawings for mechanical enclosures, CNC routing, laser cutting, and AutoCAD integration.

**Parameters:**
- **`fileName`** (`string`, _optional_): Custom output filename without extension.
- **`scope`** (`"pcb" | "schematic" | "auto"`, _optional_, default: `"pcb"`): Export scope (PCB or schematic).
- **`layers`** (`string[]`, _optional_): Specific layers to include in DXF drawing.
- **`unit`** (`"mm" | "mil" | "inch"`, _optional_, default: `"mm"`): CAD drawing measurement unit.
- **`dxfVersion`** (`"R12" | "R14" | "2000" | "2004" | "2007" | "2018"`, _optional_, default: `"2004"`): AutoCAD DXF format version.
- **`destinationPath`** (`string`, _optional_): Target destination directory or output file path.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_get_device_details`

**Scope:** Library & Component RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Fetches the complete device definition, schematic symbol pinout, PCB footprint pad geometry, and pin-to-pad correspondence mapping by device UUID, LCSC part code (e.g., `"C1523"`), or placed component designator (e.g., `"U1"`). Evaluates mapping integrity and detects unmapped pins or extra footprint pads.

**Parameters:**
- **`deviceUuid`** (`string`, _optional_): Library device UUID.
- **`designator`** (`string`, _optional_): Placed component designator in active schematic/PCB (e.g., `"U1"`).
- **`lcscCode`** (`string`, _optional_): LCSC component part code (e.g., `"C1523"`).
- **`includePinPadMap`** (`boolean`, _optional_, default: `true`): Whether to include the detailed pin-to-pad mapping table.
- **`includeRaw`** (`boolean`, _optional_, default: `false`): Include raw underlying primitive data.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_compare_devices`

**Scope:** Library & Component RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Compares two component devices (by UUID, LCSC code, or designator) evaluating pinout matching, footprint geometry, JLCPCB stock availability, and drop-in replacement feasibility. Normalizes power/ground/reset pin aliases and flags electrical type or naming conflicts.

**Parameters:**
- **`deviceA`** (`string`, **required**): First device UUID, LCSC part number (e.g., `"C1523"`), or component designator (e.g., `"U1"`).
- **`deviceB`** (`string`, **required**): Second device UUID, LCSC part number (e.g., `"C2040"`), or component designator (e.g., `"U2"`).
- **`strictPinout`** (`boolean`, _optional_, default: `true`): Strictly compare pin electrical types in addition to pin names.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_verify_pin_pad_mapping`

**Scope:** Library & Component RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Validates 1-to-1 correspondence between schematic symbol pins and PCB footprint pads across all components on the active canvas or for a specific component. Identifies unmapped pins, unmapped pads, and potential netlist connectivity breaks.

**Parameters:**
- **`designator`** (`string`, _optional_): Optional component designator to inspect (e.g., `"U1"`). If omitted, verifies all components on active canvas.
- **`deviceUuid`** (`string`, _optional_): Optional library device UUID to verify.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_export_manufacturing_package`

**Scope:** PCB Manufacture RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `60000` ms)

Exports fabrication and assembly packages beyond Gerber.

**Parameters:**
- **`format`** (`"odb++" | "ipc2581c" | "ibom" | "3d_shell" | "pcb_info"`, **required**): ODB++, IPC-2581C, interactive HTML BOM, 3D enclosure shell or board information. `3d_shell` needs a 3D shell outline on the board.
- **`fileName`** (`string`, _optional_): Output file name. The extension of the format is added when it is missing.
- **`fileType`** (`"2581" | "xml" | "cvg" | "stl" | "step" | "obj"`, _optional_): `2581`, `xml` or `cvg` for `ipc2581c` (`xml` unless given). `stl`, `step` or `obj` for `3d_shell` (`step` unless given).
- **`unit`** (`"mm" | "inch"`, _optional_): Unit for ODB++ and IPC-2581C.
- **`otherData`**, **`layers`**, **`objects`** (_optional_): ODB++ options of the EasyEDA Pro API.
- **`destinationPath`** (`string`, _optional_): Folder to save into without a dialog. EasyEDA Pro allows folders such as Documents and Downloads and refuses others. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_export_test_data`

**Scope:** PCB Manufacture RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `60000` ms)

Exports files for the electrical test of the board.

**Parameters:**
- **`format`** (`"test_point" | "flying_probe" | "ipc_d_356a"`, **required**): Test point table, flying probe file or IPC-D-356A netlist.
- **`fileName`** (`string`, _optional_): Output file name. The extension of the format is added when it is missing.
- **`fileType`** (`"csv" | "xlsx"`, _optional_): Format of the test point table. `csv` unless given.
- **`destinationPath`** (`string`, _optional_): Folder to save into without a dialog. EasyEDA Pro allows folders such as Documents and Downloads and refuses others. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

### `easyeda_export_eda_interop`

**Scope:** PCB Manufacture RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `60000` ms)

Exports the active PCB for another program.

**Parameters:**
- **`format`** (`"dsn" | "altium" | "pads"`, **required**): Specctra DSN for an external autorouter, Altium Designer or PADS.
- **`fileName`** (`string`, _optional_): Output file name. The extension of the format is added when it is missing.
- **`destinationPath`** (`string`, _optional_): Folder to save into without a dialog. EasyEDA Pro allows folders such as Documents and Downloads and refuses others. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

A DSN export raises the clearances that EasyEDA Pro writes too small, and reports it in `clearancesRaised`. See [`easyeda_prepare_pcb_external_import`](#easyeda_prepare_pcb_external_import) for the full routing steps.

---

### `easyeda_batch_lookup_devices`

**Scope:** Library RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Looks up several parts in one call. Give one of `lcscIds`, `queries` or `properties`. With more than one, the first in that order is used.

**Parameters:**
- **`lcscIds`** (`string[]`, _optional_): Up to 200 LCSC numbers, such as `C1523`.
- **`allowMultiMatch`** (`boolean`, _optional_, default: `false`): Return every match of an LCSC number.
- **`queries`** (`object[]`, _optional_): Up to 100 searches of the EasyEDA Pro batch search.
- **`uid`** (`string`, _optional_): Library owner for `queries`.
- **`properties`** (`object`, _optional_): Search by attribute values.
- **`libraryUuid`** (`string`, _optional_): Library to search, for `lcscIds` and `properties`.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_list_libraries_and_cbbs`

**Scope:** Library RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Lists the system, personal, project and favorite libraries. With `assetType` and `query` it also searches one kind of asset.

**Parameters:**
- **`assetType`** (`"none" | "cbb" | "3d_model" | "simulation_model" | "symbol" | "footprint"`, _optional_, default: `none`): What to search. `cbb` is a Circuit Building Block.
- **`query`** (`string`, _optional_): Text to search.
- **`libraryUuid`** (`string`, _optional_): Library to search.
- **`limit`** (`number`, _optional_, default: `50`, max: `200`): Maximum results.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_inspect_library_asset`

**Scope:** Library RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Returns the data and geometry of one symbol or footprint, and a picture of it when asked.

**Parameters:**
- **`assetType`** (`"symbol" | "footprint"`, **required**): Kind of asset.
- **`uuid`** (`string`, **required**): UUID of the asset.
- **`libraryUuid`** (`string`, _optional_): Library of the asset. Default: the system library.
- **`subPartName`** (`string`, _optional_): One part of a symbol with several parts.
- **`includeGeometry`** (`boolean`, _optional_, default: `true`): Include pins or pads and bounds.
- **`includeRenderImage`** (`boolean`, _optional_, default: `false`): Include a picture.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_library_wizard`

**Scope:** Library Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages drawing a standard footprint or symbol on the active library editor. It replaces what is drawn there. Needs EasyEDA Pro 4.1.109 or newer. Nothing changes until it is confirmed with `easyeda_confirmed_action` (`action: "mutation"`).

**Parameters:**
- **`wizardType`** (`"footprint" | "symbol"`, **required**): What to draw.
- **`wizardParams`** (`object`, **required**): Fields of the wizard, with sizes in mm. `type` selects the wizard. Footprint: `{ "type": "DIP", "pins": 8, "pinPitch": 2.54, "leadSpan": 7.62 }`. Symbol (`DIP`, `SIP` or `QFP`): `{ "type": "DIP", "pinsOnLeft": 4, "pinsOnRight": 4 }`.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

## Front Panel Editor

These tools work on a front panel document. When the EasyEDA Pro version has no panel editor API, the snapshot says so.

### `easyeda_get_panel_snapshot`

**Scope:** Panel RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `20000` ms)

Returns the panels of the project, and the size, layers and primitives of the active one.

**Parameters:**
- **`includePrimitives`** (`boolean`, _optional_, default: `true`): Include the primitives.
- **`limit`** (`number`, _optional_, default: `200`, max: `500`): Maximum primitives of each kind.
- **`timeoutMs`** (`number`, _optional_, default: `20000`): RPC timeout in ms.

---

### `easyeda_run_panel_drc`

**Scope:** Panel RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `30000` ms)

Runs the native design rule check of the active front panel.

**Parameters:**
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_export_panel`

**Scope:** Panel RPC (`readOnlyHint: true`, `destructiveHint: false`, default timeout: `60000` ms)

Exports the active front panel.

**Parameters:**
- **`format`** (`"svg" | "preview_svg" | "pdf"`, _optional_, default: `svg`): Manufacturing SVG, preview SVG or PDF.
- **`svgMargin`** (`number`, _optional_): Margin of the SVG.
- **`fileName`** (`string`, _optional_): Output file name.
- **`destinationPath`** (`string`, _optional_): Folder to save into without a dialog. EasyEDA Pro allows folders such as Documents and Downloads and refuses others. A relative folder such as `exports` is created inside the EasyEDA documents folder.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

---

## SPICE Simulation Feasibility

### `easyeda_evaluate_spice_support`

**Scope:** Schematic Analysis RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Performs a feasibility study of analog circuit SPICE simulation on the active schematic. Inspects placed components, verifies Node 0 / Ground datum connectivity, checks for power/stimulus sources, audits SPICE model availability, calculates a simulation readiness score (`0`–`100%`), and documents platform constraints and limitations.

**Parameters:**
- **`groundNet`** (`string`, _optional_, default: `"GND"`): Net name expected as ground datum (mapped to SPICE node 0).
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_generate_spice_netlist`

**Scope:** Netlist Export RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Generates a syntactically valid SPICE circuit netlist (`.cir` / `.sp`) from the active schematic with ground-to-0 normalization, primitive RLC elements, built-in semiconductor models, and configurable simulation directives (`.op`, `.tran`, `.ac`, `.dc`) for execution in external engines (ngspice, LTspice, Xyce).

**Parameters:**
- **`analysisType`** (`"op" | "tran" | "ac" | "dc"`, _optional_, default: `"op"`): Simulation analysis type directive.
- **`analysisParams`** (`string`, _optional_): Directive parameters (e.g., `"1u 10m"` for `.tran`, or `"10 1 1Meg"` for `.ac`).
- **`groundNet`** (`string`, _optional_, default: `"GND"`): Net name to map to SPICE datum node 0.
- **`includeSubcircuits`** (`boolean`, _optional_, default: `true`): Whether to include X subcircuit cards for ICs.
- **`includeDefaultModels`** (`boolean`, _optional_, default: `true`): Include built-in generic diode and BJT `.model` definitions.
- **`fileName`** (`string`, _optional_): Optional output file name without extension.
- **`destinationPath`** (`string`, _optional_): Optional destination directory or output file path.
- **`target`** (`object`, _optional_): Expected document target specification.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

## Full EasyEDA Pro API Access {#full-api-access}

These three tools reach the parts of the official EasyEDA Pro API that have no tool of their own: BGA fanout, background autorouting jobs, pad pair groups, named stackups and rule sets, net colors, region queries, document source and more. Prefer a specific `easyeda_*` tool when one exists.

The method list comes from `@jlceda/pro-api-types`. A documented method can be missing from the installed editor, so `easyeda_search_api` also reports `availableInEditor` while EasyEDA Pro is connected.

### `easyeda_search_api`

**Scope:** Local MCP Server (`readOnlyHint: true`)

Searches methods by English keywords. An exact name also returns the types it needs.

**Parameters:** `query` (required), `limit` (`1`–`50`, default `12`).

### `easyeda_call_api`

**Scope:** Read RPC (`readOnlyHint: true`, default timeout: `30000` ms)

Calls one method that only reads. Methods that change something are refused.

**Parameters:** `method` (required), `args`, `fields` (keep only these fields), `maxItems` (default `100`), `maxChars` (default `12000`), `target`, `timeoutMs`.

```json
{
  "method": "pcb_Primitive.findPrimitives",
  "args": [{ "net": "GND", "layers": [1], "limit": 50 }],
  "fields": ["items", "nextCursor"]
}
```

### `easyeda_prepare_api_calls`

**Scope:** Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages 1 to 20 calls. The preview shows the current state of every primitive that a `modify` or `delete` names. Confirm with `easyeda_confirmed_action` (`action: "mutation"`).

**Parameters:**
- **`calls`** (`array`, **required**): 1 to 20 objects with `method` (such as `pcb_Document.fanout`) and `args`, the arguments in order.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

| Argument value | Meaning |
| --- | --- |
| `"$undefined"` | Skip an optional argument |
| `{"$polygon": [0, 0, "L", 100, 0, 100, 100, 0, 0]}` | A PCB polygon |
| `{"$file": {"name": "board.ses", "text": "..."}}` | A file, as `text` or `base64` |
| `{"$ref": 0}` or `{"$ref": 0, "path": "primitiveId"}` | The result of an earlier call, or one of its fields |

If one of those primitives changes after the preview, the confirmation is refused with `stale_mutation`.

Orders, project and folder deletion, project sharing, network, disk, account data and editor interface methods are blocked. See [Safety Model](./safety.md#full-api-access).

```json
{
  "calls": [
    {
      "method": "pcb_Document.fanout",
      "args": [{ "componentIds": ["<U1 primitive id>"], "fanoutType": "BGA" }]
    }
  ]
}
```

---

## Confirmation-Gated Actions

### `easyeda_confirmed_action`

**Scope:** Mutating Editor RPC (`readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: false`, default timeout: `60000` ms)

Executes a mutating EasyEDA Pro action only after human confirmation is verified.

**Parameters:**
- **`action`** (`"save" | "importChanges" | "autoroute" | "autolayout" | "nativeAutoRoute" | "nativeAutoLayout" | "unroute" | "importAutoRouteFile" | "importAutoLayoutFile" | "editDrcRules" | "mutation" | "undoMutation"`, **required**): Target mutation to execute.
  - Native operations: `autoroute` (when without file) or `nativeAutoRoute`, `autolayout` (when without file) or `nativeAutoLayout`, and `unroute` (destructive track/via clearing).
  - External file imports: `importAutoRouteFile` or `autoroute` with `params.file`, `importAutoLayoutFile` or `autolayout` with `params.file`.
  - Mutation lifecycle: `mutation` (applies staged mutations with `params: { mutationId }`).
  - `undoMutation` undoes a PCB batch, import, route or placement with `params: { mutationId }`, on EasyEDA Pro 4.1.93 and later. It works on the newest one first, and only while the board is as that change left it. Otherwise nothing is undone and the error says why. The board is compared with how it was before the change, and `verified: false` means that this kind of change cannot be seen in that comparison.
  - `importChanges` is refused with `import_would_remove_parts` when parts exist only on the PCB. Use `easyeda_prepare_schematic_pcb_sync`, whose preview names them. It is refused with `import_not_checked` when one side could not be read. An optional `params.uuid` must be the schematic of the active board.
- **`confirmation`** (`string`, **required**):
  - For **`editDrcRules`**: exact string `CONFIRM editDrcRules <editId>` matching the prepared UUID.
  - For **`mutation`**: exact token `CONFIRM <domain>:<action> <mutationId>`.
  - For **`undoMutation`**: exact text `CONFIRM undo <mutationId>`.
  - For **`save`**, **`importChanges`**, **`autoroute`**, **`autolayout`**, **`unroute`**: explicit phrase containing `I confirm`, `confirmed`, `confirma`, or `confirmo`.
- **`params`** (`object`, _optional_): Required for `editDrcRules` (`{ "editId": "<UUID>" }`) and for `mutation` and `undoMutation` (`{ "mutationId": "<UUID>" }`).
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

For staged mutations (`action: "mutation"`), the extension also tracks a 45-second execution deadline,
independent of the RPC timeout. A deadline returns `status: "unknown"`, not proof of cancellation.
Query `easyeda_get_mutation_result` with the same mutation ID; never replay an uncertain write.
The result includes `phase`, execution timestamps, and `execution` diagnostics (`timeoutMs`,
`elapsedMs`, `lockHeld`, and recovery guidance). Busy errors include the active mutation record.

The original operation remains observed after the deadline. Late completion runs readback and
updates the retained result; late rejection preserves uncertainty and releases the lock. A completed write whose readback fails validation or serialization remains `unknown`, with the
original error and mutation ID available for inspection; it is not evidence that the write failed.
Wire rename readback stores explicit plain state fields and verifies the returned net name.
A pending
executor retains its lock because the native SDK write cannot be cancelled by a JavaScript timeout.
If it never settles, reload the extension and inspect the document before preparing another write.
A stalled read-only lifecycle readback releases its lock at the deadline; its eventual completion
cannot unlock another mutation. Executors that perform their own writes and readback internally
are conservatively treated as pending writes until the entire executor settles.


::: code-group

```json [Apply Prepared DRC Edit]
{
  "action": "editDrcRules",
  "params": { "editId": "bd549553-e96d-4c9b-bb1f-f8e8ac28cf89" },
  "confirmation": "CONFIRM editDrcRules bd549553-e96d-4c9b-bb1f-f8e8ac28cf89"
}
```

```json [Save Active Document]
{
  "action": "save",
  "confirmation": "I confirm saving the document"
}
```

:::

---

## From-Zero AI Design & Batch Builders

The following tools enable an AI assistant to bootstrap a brand-new EasyEDA Pro project from scratch, author custom library symbols/footprints/devices, assemble complete schematics with automatic pin-to-pin wiring, and execute bulk PCB placement and routing in single-confirmation batches.

### `easyeda_list_teams`

**Scope:** Project Read RPC (`readOnlyHint: true`, default timeout: `15000` ms)

Lists direct and involved EasyEDA Pro teams plus the current active team via `eda.dmt_Team` (online mode). Omit `teamUuid` when creating projects to default to personal storage.

---

### `easyeda_close_document`

**Scope:** Workspace Control RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `20000` ms)

Closes an open document tab via `eda.dmt_EditorControl.closeDocument(tabId)`. Accepts `tabId`, `documentId`, or omits both to close the currently active tab. EasyEDA Pro drops unsaved changes without asking, so save first.

**Parameters:**
- **`tabId`** (`string`, _optional_): Tab to close.
- **`documentId`** (`string`, _optional_): Document whose tab is closed.
- **`discardUnsavedChanges`** (`boolean`): Must be `true`, or the call is refused.
- **`timeoutMs`** (`number`, _optional_, default: `20000`): RPC timeout in ms.

---

### `easyeda_prepare_library_item`

**Scope:** Library Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages creating a new custom library item via `eda.lib_Symbol.create`, `eda.lib_Footprint.create`, or `eda.lib_Device.create` (binding symbol + footprint + LCSC/BOM properties). Automatically resolves `eda.lib_LibrariesList.getPersonalLibraryUuid()` when `libraryUuid` is omitted, and optionally opens the new item in the editor.

**Parameters:**
- **`action`** (`"createSymbol" | "createFootprint" | "createDevice"`, **required**): What to create.
- **`name`** (`string`, **required**): Name of the new item.
- **`libraryUuid`** (`string`, _optional_): Target library. Default: the personal library.
- **`classification`** (`string[] | object`, _optional_): Category of the item.
- **`symbolType`** (`number | string`, _optional_): EasyEDA symbol type for `createSymbol`. Default: `2`, a component.
- **`association`** (`object`, _optional_): For `createDevice`: `symbolUuid`, `footprintUuid`, `model3D` and the like.
- **`property`** (`object`, _optional_): For `createDevice`: `designator`, `addIntoBom`, `addIntoPcb`, `manufacturer`, `supplierId` and the like.
- **`otherProperty`** (`object`, _optional_): Extra attributes for `createSymbol` and `createFootprint`.
- **`description`** (`string`, _optional_): Description of the item.
- **`openAfterCreate`** (`boolean`, _optional_, default: `false`): Open the new item in the editor.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_symbol_pin`

**Scope:** Library Mutation RPC (`readOnlyHint: false`, `destructiveHint: true`, default timeout: `30000` ms)

Stages creating (`createPin` or batch `createPins` up to 200 pins), modifying (`modifyPin`), or deleting (`deletePin`) pins inside the active Symbol Editor via `eda.sch_PrimitivePin`. A symbol must be the active document.

**Parameters:**
- **`action`** (`"createPin" | "createPins" | "modifyPin" | "deletePin"`, **required**): Operation to stage.
- **`pins`** (`array`, _optional_): For `createPins`: 1 to 200 pins, each with `x`, `y`, `pinNumber` and the optional fields below.
- **`x`**, **`y`** (`number`, _optional_): Position. Required for `createPin`.
- **`pinNumber`** (`string`, _optional_): Pin number. Required for `createPin`.
- **`pinName`** (`string`, _optional_): Pin name.
- **`rotation`** (`number`, _optional_): `0`, `90`, `180` or `270`.
- **`pinLength`** (`number`, _optional_): Length of the pin.
- **`pinColor`** (`string`, _optional_): Color of the pin.
- **`pinShape`**, **`pinType`** (`string | number`, _optional_): Shape and electrical type, as the EasyEDA Pro API names them.
- **`primitiveId`** (`string`, _optional_): Pin for `modifyPin` or `deletePin`.
- **`primitiveIds`** (`string[]`, _optional_): Several pins for `deletePin`.
- **`properties`** (`object`, _optional_): Fields to change with `modifyPin`, as an alternative to the ones above.
- **`timeoutMs`** (`number`, _optional_, default: `30000`): RPC timeout in ms.

---

### `easyeda_prepare_schematic_batch`

**Scope:** Schematic Batch Mutation RPC (`readOnlyHint: true`, default timeout: `60000` ms)

Stages up to **100 ordered schematic operations** in a single preview and single confirmation.

**Parameters:**
- **`operations`** (`array`, **required**): 1 to 100 operations, each with a `type` and its own fields.
- **`stopOnError`** (`boolean`, _optional_, default: `true`): Stop at the first operation that fails.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

**Operation types:**
- `createComponent` (by `lcscId`, `device` search query, or device object — automatically reads and registers exact pin coordinates!). The preview names the part found for each query.
- `createWire` (by explicit `coordinates` **or** `fromPin` / `toPin` such as `"R1.2"` → `"LED1.1"` with `routing: "direct" | "orthogonal_h" | "orthogonal_v"`)
- `createNetFlag` (`Power`, `Ground`, `AnalogGround`, `ProtectGround` — supports `attachToPin` with optional `offsetX`/`offsetY` stub wire)
- `createPort`, `addNetLabel`, `createText`, `createRectangle`

Pin references and designators are looked up on the active sheet. A component that is only on another sheet is refused with `component_on_other_page`, because the editor does not write to a sheet that is not active.

The editor needs up to 2 s per component, and a call waits 45 s. After that the result is `unknown` while the batch goes on. Poll `easyeda_get_mutation_result`, which shows `progress`, until `lockHeld` is false. Opening, closing or comparing documents is refused with `mutation_busy` until then.

---

### `easyeda_prepare_pcb_batch`

**Scope:** PCB Batch Mutation RPC (`readOnlyHint: true`, default timeout: `60000` ms)

Stages up to **100 ordered PCB operations** in a single preview and single confirmation.

**Parameters:**
- **`operations`** (`array`, **required**): 1 to 100 operations, each with a `type` and its own fields.
- **`stopOnError`** (`boolean`, _optional_, default: `true`): Stop at the first operation that fails.
- **`timeoutMs`** (`number`, _optional_, default: `60000`): RPC timeout in ms.

**Operation types:**
- `moveComponent` (supports `x`, `y`, `rotation`, `layer`), `rotateComponent`, `flipComponent`
- `modifyComponentText`: changes the designator text of a `component` (`x`, `y`, `rotation`, `layer`, `fontName`, `fontSize`, `lineWidth`, `visible`, `primitiveLock`). `x`, `y`, `fontSize` and `lineWidth` are in mil (1 mm is 39.37 mil). Capital letters are drawn at about 0.7 of `fontSize`, so letters 1.0 mm high need a `fontSize` of about 57. `rotation` is the absolute angle, and 0 keeps the text upright. The text turns around its `x`, `y` corner, so to turn a text of 180 to 0 without moving it, also set `x` and `y` to the `minX` and `minY` of its `bounds`. Set `key` to change another attribute text. The preview shows the current values, and each text is read back after the change. `easyeda_get_pcb_annotations` with `includeComponentTexts: true` lists the texts with their bounds
- `createTrack` (supports `startX`/`startY`/`endX`/`endY` or multi-segment `points: [x1, y1, x2, y2, ...]`)
- `modifyTrack` (`primitiveId` plus any of `net`, `layer`, `startX`, `startY`, `endX`, `endY`, `lineWidth`, `primitiveLock`) and `modifyVia` (`primitiveId` plus any of `net`, `x`, `y`, `diameter`, `holeDiameter`, `primitiveLock`). `modifyTrack` also accepts arcs on copper
- `deleteTrack` and `deleteVia` (`primitiveIds`, or one `primitiveId`). `deleteTrack` also deletes arcs on copper. Get the ids from `easyeda_get_pcb_tracks` and `easyeda_get_pcb_vias`
- `createVia` (requires `holeDiameter` and a larger `diameter`), `createPad`, `createArc`, `createLine`, `createString`, `createCopperZone` (needs an existing `net`), `createKeepout`, `rebuildCopper`. The `polygon` of a zone or keepout is `[x1, y1, x2, y2, ...]`, `[{x, y}, ...]` or the editor's own source such as `["R", x, y, width, height, 0, 0]`

Edits and deletions show the current values in `preview.before.editedRoutes` and are read back. The batch is refused as `stale_mutation` when one of those tracks or vias changed after the preview, and as `primitive_locked` when one is locked. A batch edits each track or via once, and at most 500 of them.

**Routing check.** The result has a `check` made before anything is drawn, with the whole batch taken into account. `easyeda_prepare_pcb_track_via` has it too.
- `violations`: copper closer than the board's default spacing rule allows, holes too close, tracks too close to the board edge or inside a keepout area. Only conflicts that involve something the batch adds, edits or moves are listed.
- `openNets`: nets touched by the batch whose pads are still in separate groups. `islandsBefore` shows whether they already were.
- `looseCopper`: tracks and vias that reach no pad.
- `netsWithCopperZone`: nets left out of the connection check because a copper zone may join them.
- `notChecked`: what the check could not judge, such as unusual pad shapes, parts that change sides and spacing rules of single nets.

The check warns and does not block. It does not replace `easyeda_run_drc` after the change.

On EasyEDA Pro 4.1.93 and later the batch is one undo step. If it stops halfway, it is rolled back. The tracks and vias are then compared with how they were, because the editor can confirm a rollback that leaves some behind, and the error says what remains. On older versions the error lists what was already applied.

The editor cuts a track where another one of the same net touches it, and joins tracks that continue each other. The batch therefore draws all its tracks together, already cut and joined, after its moves, pads and route edits. An old track that continues a new one is replaced by the joined track, which stays locked if one of them was. This way one undo restores the board. `modifyTrack` works the same way when the new place meets others of the net: the track then gets new ids, listed in `primitiveIds`. `primitiveIds` lists the pieces that cover an operation, so two operations can share one.

---

### End-to-End "From Zero to Manufactured PCB" AI Workflow

1. **Bootstrap Project:** `easyeda_prepare_project_document` with `action: "bootstrapProject"`, `projectFriendlyName: "My Board"` → confirm with `easyeda_confirmed_action` (creates project, schematic, PCB, board link, and opens the first schematic sheet).
2. **Lookup Parts (or Create Custom):** `easyeda_batch_lookup_devices` / `easyeda_search_library` (or `easyeda_prepare_library_item` + `easyeda_prepare_symbol_pin` for custom parts).
3. **Build Schematic in Batches:** `easyeda_prepare_schematic_batch` placing components, pin-to-pin wires (`fromPin` / `toPin`), `Power`/`Ground` net flags (`attachToPin`), ports, and block annotations → confirm once per functional block.
4. **Verify & Save Schematic:** `easyeda_run_schematic_erc`, `easyeda_find_unconnected_pins`, `easyeda_verify_connections`, then `easyeda_confirmed_action` (`action: "save"`).
5. **Sync to PCB & Define Outline:** `easyeda_open_document` (PCB) → `easyeda_prepare_schematic_pcb_sync` (`action: "syncToPcb"`) → `easyeda_prepare_board_outline` → `easyeda_prepare_pcb_layer` (2/4/6+ copper layers).
6. **Place, Route & Pour:** `easyeda_prepare_pcb_layout` calculates part positions and `easyeda_prepare_pcb_routing` calculates the routes. Place connectors, antennas, power parts and differential pairs yourself first with `easyeda_prepare_pcb_batch`, which also draws holes, critical tracks, silkscreen and copper zones (`rebuildCopper`).
7. **Validate & Export:** `easyeda_run_drc`, `easyeda_run_pcb_dfm`, `easyeda_get_pcb_3d_inspection`, `easyeda_confirmed_action` (`action: "save"`), then `easyeda_export_gerber`, `easyeda_export_bom`, `easyeda_export_cpl`, `easyeda_export_manufacturing_package`.
