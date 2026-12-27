/** One pin or pad: its number, its net ("" when it has none) and, from the schematic, its name. */
export type PinNet = { net: string; name?: string };

export type NetlistComponent = {
  designator: string;
  footprint?: string;
  /** False when the part is set not to be sent to the board. */
  onBoard: boolean;
  pins: Map<string, PinNet>;
};

export type SchematicNetlist = {
  /** By designator in capital letters. */
  components: Map<string, NetlistComponent>;
  /** Designators used by more than one part. Their pins cannot be told apart. */
  duplicates: string[];
};

/** The nets of the pads of each PCB part, by designator in capital letters and by pad number. */
export type PadNets = Map<string, Map<string, Set<string>>>;

export type PinMismatch = {
  pin: string;
  pinName?: string;
  /** Empty when the pin has no net on that side. */
  schematicNet: string;
  pcbNet: string;
  problem: "wrong_net" | "not_connected_on_pcb" | "connected_only_on_pcb" | "no_pad";
};

export type PinNetComparison = {
  comparedPins: number;
  mismatches: PinMismatch[];
  /** Nets with another name on the PCB that join exactly the same pins. */
  renamedNets: Array<{ schematicNet: string; pcbNet: string }>;
};

const isRecord = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null;

/**
 * Reads the netlist that the editor gives in its own JSON format. It covers every sheet, open or not.
 * Returns undefined for any other content, so that an unread netlist is not taken for an empty circuit.
 */
export function parseEasyEdaNetlist(text: unknown): SchematicNetlist | undefined {
  if (typeof text !== "string" || !text.trim().startsWith("{")) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(data) || !isRecord(data.components)) return undefined;

  const components = new Map<string, NetlistComponent>();
  const duplicates = new Set<string>();
  for (const entry of Object.values(data.components)) {
    if (!isRecord(entry) || !isRecord(entry.props)) continue;
    const designator = String(entry.props.Designator ?? "").trim();
    if (!designator) continue;
    const key = designator.toUpperCase();
    if (components.has(key)) duplicates.add(designator);
    const pins = new Map<string, PinNet>();
    for (const [number, pin] of Object.entries(isRecord(entry.pinInfoMap) ? entry.pinInfoMap : {})) {
      if (!isRecord(pin)) continue;
      const name = String(pin.name ?? "").trim();
      pins.set(String(pin.number ?? number).trim(), {
        net: String(pin.net ?? "").trim(),
        ...(name ? { name } : {})
      });
    }
    const footprint = String(entry.props.FootprintName ?? "").trim();
    components.set(key, {
      designator,
      ...(footprint ? { footprint } : {}),
      onBoard: String(entry.props["Convert to PCB"] ?? "yes").toLowerCase() !== "no",
      pins
    });
  }
  return { components, duplicates: [...duplicates] };
}

function pinsByNet(pins: Array<{ pin: string; net: string }>): Map<string, string> {
  const groups = new Map<string, string[]>();
  for (const { pin, net } of pins) if (net) groups.set(net, [...(groups.get(net) ?? []), pin]);
  return new Map([...groups].map(([net, members]) => [net, members.sort().join(" ")]));
}

/**
 * Compares the net of every pin with the net of its pads, for the parts that exist on both sides.
 * A net that only changed its name joins the same pins, so it is reported apart from a wrong connection.
 */
export function comparePinNets(schematic: SchematicNetlist, pcb: PadNets): PinNetComparison {
  const skip = new Set(schematic.duplicates.map((designator) => designator.toUpperCase()));
  const pairs: Array<{ pin: string; name?: string; sch: string; pcb: string }> = [];
  const mismatches: PinMismatch[] = [];

  for (const [key, component] of schematic.components) {
    const pads = pcb.get(key);
    if (!pads || pads.size === 0 || skip.has(key)) continue;
    for (const [number, { net, name }] of component.pins) {
      const pin = `${component.designator}.${number}`;
      const nets = pads.get(number);
      if (nets) {
        // Pads that share a number must all have the net of the pin.
        for (const padNet of nets) pairs.push({ pin, name, sch: net, pcb: padNet });
      } else if (net) {
        mismatches.push({ pin, ...(name ? { pinName: name } : {}), schematicNet: net, pcbNet: "", problem: "no_pad" });
      }
    }
    for (const [number, nets] of pads) {
      if (component.pins.has(number)) continue;
      for (const padNet of nets) {
        if (padNet) pairs.push({ pin: `${component.designator}.${number || "?"}`, sch: "", pcb: padNet });
      }
    }
  }

  const schGroups = pinsByNet(pairs.map(({ pin, sch }) => ({ pin, net: sch })));
  const pcbGroups = pinsByNet(pairs.map(({ pin, pcb: net }) => ({ pin, net })));
  const renamed = new Map<string, string>();
  for (const pair of pairs) {
    if (pair.sch === pair.pcb) continue;
    if (pair.sch && pair.pcb && schGroups.get(pair.sch) === pcbGroups.get(pair.pcb)) {
      renamed.set(pair.sch, pair.pcb);
      continue;
    }
    mismatches.push({
      pin: pair.pin,
      ...(pair.name ? { pinName: pair.name } : {}),
      schematicNet: pair.sch,
      pcbNet: pair.pcb,
      problem: !pair.pcb ? "not_connected_on_pcb" : !pair.sch ? "connected_only_on_pcb" : "wrong_net"
    });
  }
  return {
    comparedPins: new Set(pairs.map(({ pin }) => pin)).size,
    mismatches: mismatches.sort((a, b) => a.pin.localeCompare(b.pin, "en", { numeric: true })),
    renamedNets: [...renamed].map(([schematicNet, pcbNet]) => ({ schematicNet, pcbNet }))
  };
}
