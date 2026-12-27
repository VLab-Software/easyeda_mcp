/**
 * Decides what the generic EasyEDA API tools may do with each `eda.<class>.<method>`.
 * The server uses it to describe methods and the extension enforces it again before every call.
 */
export type ApiAccess = "read" | "write" | "blocked";
export type ApiPolicy = { access: ApiAccess; reason?: string };

export const API_METHOD_PATTERN = /^[a-z]{3}_[A-Za-z0-9]+\.[A-Za-z][A-Za-z0-9_]*$/;

const BLOCKED: Array<[RegExp, string]> = [
  [/Order(?![a-z])/, "It places or links to a purchase order. Orders stay with the user."],
  [/^dmt_Folder\.deleteFolder$/, "It may delete the projects in the folder. Do this in EasyEDA Pro."],
  [
    /^dmt_Project\.(deleteProject|moveProject|modifyProjectCollaborationMode)$/,
    "It deletes a project or changes who can reach it. Do this in EasyEDA Pro."
  ],
  [/^dmt_Source/, "It is an internal API that writes project files behind the editor."],
  [/^sys_Environment\.getUserInfo$/, "It returns personal account data."],
  [/^sys_Setting\.restoreDefault$/, "It resets the user's EasyEDA Pro settings."],
  [
    /^sys_(WebSocket|ClientUrl|ExternalApi|Storage|MessageBus|FileSystem)\./,
    "It reaches the network, the disk or extension storage directly."
  ],
  [
    /^sys_(Dialog|MessageBox|Message|ToastMessage|LoadingAndProgressBar|IFrame|Window|HeaderMenu|ShortcutKey|I18n|Timer|Log|Help)\./,
    "It only changes the editor's own interface."
  ],
  [/^[a-z]+_(Event|RightClickMenu)\./, "It needs a callback, which cannot be sent through MCP."],
  [
    /\.(registerExtendLibrary|withLibReadyGuard|callDeviceStandardizationApi)$/,
    "It needs a callback, which cannot be sent through MCP."
  ],
  [/WithMouse$/, "It waits for the user to click on the canvas."],
  [
    /^pcb_Document\.(begin|commit|rollback)CommandGroup$/,
    "Undo groups are opened and closed automatically around confirmed PCB calls."
  ]
];

const READ_CLASSES = /^(sys_Math|sys_Unit|sys_Tool|sys_FormatConversion|sch_Utils|pcb_MathPolygon)\./;
// "convert" is not here: pnl_EditControl.convertStrokeToShape and convertBaseShapeToPath change the panel.
const READ_METHODS =
  /\.(get|is|find|search|check|calculate|has|exists|extract|waitFor)(?![a-z])|^pcb_Document\.convert(Canvas|Data)Origin/;

export function classifyApiMethod(method: string): ApiPolicy {
  if (!API_METHOD_PATTERN.test(method)) {
    return { access: "blocked", reason: 'Use the form "pcb_Document.getPrimitivesInRegion".' };
  }
  if (method.split(".")[1] in Object.prototype) {
    return { access: "blocked", reason: "It is not an EasyEDA Pro API method." };
  }
  const blocked = BLOCKED.find(([pattern]) => pattern.test(method));
  if (blocked) return { access: "blocked", reason: blocked[1] };
  return { access: READ_CLASSES.test(method) || READ_METHODS.test(method) ? "read" : "write" };
}
