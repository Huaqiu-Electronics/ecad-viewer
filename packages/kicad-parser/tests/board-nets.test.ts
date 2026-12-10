import { BoardParser } from "../src/board_parser";

it("maps named networks to shared codes and preserves legacy codes", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20260206)
        (segment (net "GND"))
        (net 1 "OLD")
        (arc (net "GND"))
        (segment (net 1))
        (via (net "GND"))
        (zone (net "GND"))
        (footprint "Example"
            (pad "1" smd rect (net "GND"))
            (pad "2" smd rect (net "")))
    )`);

    const gnd = board.nets.find((net) => net.name === "GND");
    expect(gnd?.number).toBeGreaterThan(1);
    expect(board.nets.find((net) => net.name === "OLD")?.number).toBe(1);
    expect(board.segments.map((item) => item.net)).toEqual([
        gnd?.number,
        gnd?.number,
        1,
    ]);
    expect(board.vias[0]?.net).toBe(gnd?.number);
    expect(board.zones[0]).toMatchObject({
        net: gnd?.number,
        net_name: "GND",
    });
    expect(board.footprints[0]?.pads.map((item) => item.net)).toEqual([
        gnd,
        { number: 0, name: "" },
    ]);
});

it("isolates undeclared numeric references from generated codes", () => {
    const board = new BoardParser().parse(
        '(kicad_pcb (segment (net "GND")) (via (net 1)))',
    );
    expect(board.segments[0]?.net).toBe(1);
    expect(board.vias[0]?.net).toBe(-1);
    expect(board.nets).toEqual([{ number: 1, name: "GND" }]);
});

it("isolates ambiguous legacy codes without rejecting the board", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 1 "GND")
        (net 1 "VCC")
        (net 1 "GND")
        (segment (net 1))
        (via (net "GND"))
        (via (net "VCC"))
    )`);
    expect(board.segments[0]?.net).toBe(-1);
    expect(board.vias.map((via) => via.net)).toEqual([1, 2]);
    expect(board.nets).toEqual([
        { number: 1, name: "GND" },
        { number: 2, name: "VCC" },
    ]);
});

it("reuses the same network for duplicate legacy names", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 1 "GND")
        (net 2 "GND")
        (segment (net 1))
        (via (net 2))
        (arc (net "VCC"))
    )`);
    expect(board.segments.map((item) => item.net)).toEqual([1, 3]);
    expect(board.vias[0]?.net).toBe(1);
    expect(board.nets).toEqual([
        { number: 1, name: "GND" },
        { number: 3, name: "VCC" },
    ]);
});

it("ignores invalid declarations and isolates malformed references", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net -2 "BAD")
        (net 0 "BAD")
        (net 3 "")
        (net 4)
        (net)
        (net 1 "GND")
        (segment (net))
        (via (net (invalid)))
        (footprint "Example" (pad "1" smd rect (net)))
        (segment (net 1))
    )`);
    expect(board.nets).toEqual([{ number: 1, name: "GND" }]);
    expect(board.segments.map((item) => item.net)).toEqual([-1, 1]);
    expect(board.vias[0]?.net).toBe(-1);
    expect(board.footprints[0]?.pads[0]?.net?.number).toBe(-1);
});

it("isolates new names when no safe numeric code is available", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 9007199254740991 "GND")
        (segment (net "VCC"))
        (via (net "GND"))
    )`);
    expect(board.segments[0]?.net).toBe(-1);
    expect(board.vias[0]?.net).toBe(Number.MAX_SAFE_INTEGER);
});

it("isolates a conflicting legacy pad without rejecting the board", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 1 "GND")
        (footprint "Example" (pad "1" smd rect (net 1 "VCC")))
    )`);
    expect(board.footprints[0]?.pads[0]?.net).toEqual({ number: -1, name: "" });
    expect(board.nets).toEqual([{ number: 1, name: "GND" }]);
});

it("recovers a missing legacy pad ID by its explicit name", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 2 "GND")
        (footprint "Example" (pad "1" smd rect (net 7 "GND")))
    )`);
    expect(board.footprints[0]?.pads[0]?.net).toEqual({ number: 2, name: "GND" });
    expect(board.nets).toEqual([{ number: 2, name: "GND" }]);
});

it("resolves legacy zone names after reading all zone properties", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 1 "GND")
        (net 2 "VCC")
        (zone (net_name "VCC") (net 1) (layer "F.Cu"))
        (zone (net 9) (net_name "NEW") (layer "B.Cu"))
        (zone (net 1) (net_name "GND") (layer "F.Cu"))
    )`);
    expect(board.zones.map((zone) => [zone.net, zone.net_name])).toEqual([
        [2, "VCC"],
        [3, "NEW"],
        [1, "GND"],
    ]);
});

it("isolates conflicting names in mixed-format zones", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (zone (net "GND") (net_name "VCC") (layer "F.Cu"))
        (segment (net "GND"))
    )`);
    expect(board.zones[0]).toMatchObject({ net: -1, net_name: "", layer: "F.Cu" });
    expect(board.segments[0]?.net).toBe(1);
    expect(board.nets).toEqual([{ number: 1, name: "GND" }]);
});

it("does not assign networks to keepouts or non-copper zones", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (zone (net "GND") (layer "F.Cu") (keepout (tracks not_allowed)))
        (zone (net "GND") (layer "F.SilkS"))
        (zone (net "GND") (layers "F.Cu" "B.Cu"))
    )`);
    expect(board.zones.map((zone) => [zone.net, zone.net_name])).toEqual([
        [0, ""],
        [0, ""],
        [1, "GND"],
    ]);
});

it("preserves quoted numeric and Unicode network names", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 7 "OLD")
        (segment (net "7"))
        (via (net "电源"))
        (arc (net "7"))
    )`);
    expect(board.nets).toEqual([
        { number: 7, name: "OLD" },
        { number: 8, name: "7" },
        { number: 9, name: "电源" },
    ]);
    expect(board.segments.map((item) => item.net)).toEqual([8, 8]);
    expect(board.vias[0]?.net).toBe(9);
});

it("shares nets across legacy modules, footprints, and board objects", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (module "Legacy" (pad "1" smd rect (net "GND")))
        (footprint "Modern" (zone (net "GND") (layer "F.Cu")))
        (via (net "GND"))
    )`);
    expect(board.footprints[0]?.pads[0]?.net?.number).toBe(1);
    expect(board.footprints[1]?.zones[0]?.net).toBe(1);
    expect(board.vias[0]?.net).toBe(1);
});

it("keeps network tables isolated across board parses", () => {
    const parser = new BoardParser();
    const first = parser.parse('(kicad_pcb (segment (net "GND")))');
    const second = parser.parse('(kicad_pcb (segment (net "VCC")))');
    expect(first.nets).toEqual([{ number: 1, name: "GND" }]);
    expect(second.nets).toEqual([{ number: 1, name: "VCC" }]);
});

it("returns empty network and copper collections before routing", () => {
    const board = new BoardParser().parse(
        '(kicad_pcb (version 20260206) (footprint "Example"))',
    );
    expect(board.nets).toEqual([]);
    expect(board.segments).toEqual([]);
    expect(board.vias).toEqual([]);
});

it("converts legacy overbar notation consistently in declarations and references", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20210424)
        (net 1 "/~RST")
        (net 2 "/~CS~_N")
        (net 3 "A~~B")
        (net 4 "~")
        (footprint "Example" (pad "1" smd rect (net 1 "/~RST")))
        (segment (net 1))
        (arc (net "/~CS~_N"))
        (zone (net 2) (net_name "/~CS~_N") (layer "F.Cu"))
        (via (net "~A B"))
    )`);
    expect(board.nets.map((net) => net.name)).toEqual([
        "/~{RST}",
        "/~{CS}_N",
        "A~B",
        "~",
        "~{A} B",
    ]);
    expect(board.footprints[0]?.pads[0]?.net?.name).toBe("/~{RST}");
    expect(board.segments.map((item) => item.net)).toEqual([1, 2]);
    expect(board.zones[0]?.net_name).toBe("/~{CS}_N");
});

it("does not rewrite network names in modern board versions", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20260206)
        (segment (net "/~RST"))
        (segment (net "/~{RST}"))
    )`);
    expect(board.nets.map((net) => net.name)).toEqual(["/~RST", "/~{RST}"]);
});

it("preserves unquoted numeric-looking names without changing net IDs", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20171130)
        (net 1 +12)
        (net 2 001)
        (footprint "Example"
            (pad "1" smd rect (net 1 +12))
            (pad "2" smd rect (net 2 001)))
        (segment (net 1))
        (zone (net 2) (net_name 001))
    )`);
    expect(board.nets).toEqual([
        { number: 1, name: "+12" },
        { number: 2, name: "001" },
    ]);
    expect(board.footprints[0]?.pads.map((pad) => pad.net?.name)).toEqual(["+12", "001"]);
    expect(board.segments[0]?.net).toBe(1);
    expect(board.zones[0]?.net_name).toBe("001");
});

it("decodes escapes once and preserves distinct network names", () => {
    const board = new BoardParser().parse(String.raw`(kicad_pcb
        (segment (net "A\\nB"))
        (segment (net "A\nB"))
        (via (net "A\"B"))
        (via (net "A\\\"B"))
        (arc (net "\xC3\xA9"))
        (arc (net "\101"))
        (arc (net "A\q"))
    )`);
    expect(board.nets.map((net) => net.name)).toEqual([
        "A\\nB", "A\nB", 'A"B', 'A\\"B', "é", "A", "A\\q",
    ]);
    expect(board.segments.map((segment) => segment.net)).toEqual([1, 2, 5, 6, 7]);
});

it("preserves explicit networks on supported copper graphics only", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (gr_line (layer "F.Cu") (net "GND"))
        (gr_circle (layer "B.Cu") (net "GND"))
        (gr_rect (layer "F.SilkS") (net "GND"))
        (footprint "Example" (fp_poly (layer "F.Cu") (net "GND")))
    )`);
    expect(board.drawings.map((item) => "net" in item ? item.net : undefined)).toEqual([1, 1, undefined]);
    expect(board.footprints[0]?.drawings[0]).toMatchObject({ net: 1 });
});

it("preserves legacy unquoted PCB symbols and custom copper layers", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20171130)
        (layers (0 Front signal) (1 3V3 power) (31 Back signal))
        (net 1 ~RESET)
        (net 2 /D_4|A_5)
        (net 3 _led)
        (net 4 10µ)
        (net 5 中文)
        (segment (net 2))
        (zone (layer 3V3) (net 2) (net_name /D_4|A_5))
        (gr_line (layer Front) (net 2))
    )`);
    expect(board.nets.map((net) => net.name)).toEqual(["~{RESET}", "/D_4|A_5", "_led", "10µ", "中文"]);
    expect(board.zones[0]?.net).toBe(2);
    expect(board.drawings[0]).toMatchObject({ net: 2 });
});

it("does not assign a network to non-plated through-hole pads", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 1 "GND")
        (footprint "Example"
            (pad "" np_thru_hole circle (net 1 "GND")))
    )`);
    expect(board.footprints[0]?.pads[0]?.net).toBeUndefined();
});
it("resolves bare and quoted symbolic net references identically", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20260206)
        (net 16 "VCC")
        (segment (net "0x10"))
        (via (net 0x10))
        (via (net 16))
        (segment (net 中文))
        (via (net "中文"))
        (segment (net ~EN))
        (via (net "~EN"))
        (segment (net /A|B))
        (via (net "/A|B"))
        (footprint "Example" (pad "1" smd rect (net 中文)))
        (zone (layer "F.Cu") (net ~EN))
        (gr_line (layer "F.Cu") (net 0x10))
    )`);
    expect(board.nets.map((net) => net.name)).toEqual(["VCC", "0x10", "中文", "~EN", "/A|B"]);
    expect(board.segments.map((item) => item.net)).toEqual([17, 18, 19, 20]);
    expect(board.vias.map((item) => item.net)).toEqual([17, 16, 18, 19, 20]);
    expect(board.footprints[0]?.pads[0]?.net).toEqual({ number: 18, name: "中文" });
    expect(board.zones[0]?.net).toBe(19);
    expect(board.drawings[0]?.net).toBe(17);
});

it("does not recover a conflicting legacy code by pad name", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (net 1 "GND")
        (net 1 "VCC")
        (net 2 "OTHER")
        (segment (net 1))
        (footprint "Example"
            (pad "1" smd rect (net 1 "GND"))
            (pad "2" smd rect (net 1 "VCC"))
            (pad "3" smd rect (net 7 "OTHER"))
            (pad "4" smd rect (net "GND")))
    )`);
    expect(board.segments[0]?.net).toBe(-1);
    expect(board.footprints[0]?.pads.map((pad) => pad.net?.number)).toEqual([-1, -1, 2, 1]);
});

it("uses the same legacy code for declarations, pads, tracks and vias", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20171130)
        (net 1e2 "GND")
        (net 16.5 001)
        (segment (net 1e2))
        (segment (net 16.5))
        (via (net 1))
        (footprint "Example"
            (pad "1" smd rect (net 1e2 "GND"))
            (pad "2" smd rect (net 1e2 GND))
            (pad "3" smd rect (net 16.5 001)))
        (zone (net 1e2) (net_name "GND") (layer "F.Cu"))
    )`);
    expect(board.nets).toEqual([{ number: 1, name: "GND" }, { number: 16, name: "001" }]);
    expect(board.segments.map((segment) => segment.net)).toEqual([1, 16]);
    expect(board.vias[0]?.net).toBe(1);
    expect(board.footprints[0]?.pads.map((pad) => pad.net)).toEqual([
        { number: 1, name: "GND" },
        { number: 1, name: "GND" },
        { number: 16, name: "001" },
    ]);
    expect(board.zones[0]?.net).toBe(1);
});

it("uses the legacy overbar default when the board version is absent", () => {
    const source = '(net 1 "/~RST") (segment (net 1)) (via (net "/~RST"))';
    const parser = new BoardParser();
    const implicit = parser.parse(`(kicad_pcb ${source})`);
    const explicit = parser.parse(`(kicad_pcb (version 20201115) ${source})`);
    expect(implicit.nets).toEqual([{ number: 1, name: "/~{RST}" }]);
    expect(implicit.nets).toEqual(explicit.nets);
    expect(implicit.vias[0]?.net).toBe(1);
    expect(implicit.version).toBeUndefined();
});

it("does not assign networks to placement rule zones", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20260206)
        (zone (layer "F.Cu") (net "RULE") (placement (enabled yes)))
        (zone (layer "F.Cu") (net "RULE") (placement (enabled no)))
        (footprint "Example" (zone (layer "F.Cu") (net "RULE") (placement (enabled yes))))
        (zone (layer "F.Cu") (net "GND"))
    )`);
    expect(board.zones.map((zone) => [zone.net, zone.net_name])).toEqual([[0, ""], [0, ""], [1, "GND"]]);
    expect(board.footprints[0]?.zones[0]).toMatchObject({ net: 0, net_name: "" });
    expect(board.nets).toEqual([{ number: 1, name: "GND" }]);
});
