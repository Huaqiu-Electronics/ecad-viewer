import { BoardParser } from "../src/board_parser";

const parser = new BoardParser();

describe("KiCad 10.99/11 footprint transform", () => {
    it("maps (transform (translate ...) (rotate ...) (scale ...)) onto at and scale", () => {
        const board = parser.parse(`(kicad_pcb
            (version 20261031)
            (generator "pcbnew")
            (generator_version "10.99")
            (footprint "e6fc4363a78a45e59b7eb0a16b4b214a"
                (layer "F.Cu")
                (uuid "032031cc-01b5-5e6c-b474-92f38f2c0287")
                (transform
                    (translate 14 49)
                    (rotate 0)
                    (scale 1 1)
                )
                (property "Reference" "SW5"
                    (at 0 -4.25 0)
                    (layer "F.SilkS")
                )
                (pad "1" smd rect
                    (at -4 -2.25)
                    (size 1.8 1.2)
                    (layers "F.Cu" "F.Mask" "F.Paste")
                )
            )
            (footprint "PinHeader_1x02_P2.54mm_Vertical"
                (layer "B.Cu")
                (transform
                    (translate 70 30)
                    (rotate -90)
                    (scale 1 1)
                )
                (property "Reference" "U2"
                    (at 0 2.38 90)
                    (layer "B.SilkS")
                    (effects
                        (font (size 1 1) (thickness 0.15))
                        (justify mirror)
                    )
                )
            )
        )`);

        expect(board.footprints).toHaveLength(2);
        expect(board.footprints[0]?.at).toEqual({
            position: { x: 14, y: 49 },
            rotation: 0,
            unlocked: false,
        });
        expect(board.footprints[0]?.scale).toEqual({ x: 1, y: 1 });
        expect(board.footprints[0]?.pads[0]?.at?.position).toEqual({
            x: -4,
            y: -2.25,
        });
        expect(board.footprints[0]?.properties_kicad_8[0]?.at?.position).toEqual({
            x: 0,
            y: -4.25,
        });
        expect(board.footprints[1]?.at).toEqual({
            position: { x: 70, y: 30 },
            rotation: -90,
            unlocked: false,
        });
        expect(board.footprints[1]?.scale).toEqual({ x: 1, y: 1 });
        expect(board.footprints[1]?.properties_kicad_8[0]?.effects.justify.mirror).toBe(true);
    });

    it("preserves independent non-uniform X/Y scale", () => {
        const board = parser.parse(`(kicad_pcb
            (version 20261217)
            (generator "pcbnew")
            (generator_version "11.0")
            (footprint "Logo:Asymmetric"
                (layer "F.Cu")
                (transform
                    (translate 126.619 60.706)
                    (rotate 90)
                    (scale 2 0.5)
                )
                (pad "1" smd rect
                    (at 1 2 90)
                    (size 2 1)
                )
            )
        )`);

        expect(board.footprints[0]?.at).toEqual({
            position: { x: 126.619, y: 60.706 },
            rotation: 90,
            unlocked: false,
        });
        expect(board.footprints[0]?.scale).toEqual({ x: 2, y: 0.5 });
        // Child coordinates stay in the library frame.
        expect(board.footprints[0]?.pads[0]?.at?.position).toEqual({ x: 1, y: 2 });
        expect(board.footprints[0]?.pads[0]?.size).toEqual({ x: 2, y: 1 });
    });

    it("falls back to unit scale for zero, negative or non-finite values", () => {
        const board = parser.parse(`(kicad_pcb
            (version 20261217)
            (footprint "BadScale"
                (layer "F.Cu")
                (transform (scale 0 -2))
            )
        )`);

        expect(board.footprints[0]?.scale).toEqual({ x: 1, y: 1 });
    });

    it("still accepts legacy footprint (at x y angle)", () => {
        const board = parser.parse(`(kicad_pcb
            (version 20240108)
            (footprint "Resistor_SMD:R_0603"
                (layer "F.Cu")
                (at 12.5 -3.25 90)
            )
        )`);

        expect(board.footprints[0]?.at).toEqual({
            position: { x: 12.5, y: -3.25 },
            rotation: 90,
            unlocked: false,
        });
        expect(board.footprints[0]?.scale).toBeUndefined();
    });

    it("defaults missing transform fields to origin, zero rotation and unit scale", () => {
        const board = parser.parse(`(kicad_pcb
            (version 20261031)
            (footprint "Empty"
                (layer "F.Cu")
                (transform)
            )
        )`);

        expect(board.footprints[0]?.at).toEqual({
            position: { x: 0, y: 0 },
            rotation: 0,
            unlocked: false,
        });
        expect(board.footprints[0]?.scale).toEqual({ x: 1, y: 1 });
    });
});
