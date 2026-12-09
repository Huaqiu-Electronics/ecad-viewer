import { BoardParser } from "../src/board_parser";

it("maps KiCad 10 names to shared board net codes and preserves legacy codes", () => {
    const board = new BoardParser().parse(`(kicad_pcb
        (version 20260206)
        (net 1 "OLD")
        (segment (net "GND"))
        (arc (net "GND"))
        (segment (net 1))
        (via (net "GND"))
        (zone (net "GND"))
        (footprint "Example" (pad "1" smd rect (net "GND")) (pad "2" smd rect (net "")))
    )`);
    const gnd = board.nets.find(net => net.name === "GND");
    expect(gnd?.number).toBeGreaterThan(1);
    expect(board.nets.find(net => net.name === "OLD")?.number).toBe(1);
    expect(board.segments.map(item => item.net)).toEqual([gnd?.number, gnd?.number, 1]);
    expect(board.vias[0].net).toBe(gnd?.number);
    expect(board.zones[0]).toMatchObject({ net: gnd?.number, net_name: "GND" });
    expect(board.footprints[0].pads.map(item => item.net)).toEqual([gnd, { number: 0, name: "" }]);
});

it("returns empty copper collections for a board before routing", () => {
    const board = new BoardParser().parse('(kicad_pcb (version 20260206) (footprint "Example"))');
    expect(board.segments).toEqual([]);
    expect(board.vias).toEqual([]);
});
