import { BoardParser } from "../src/board_parser";

const parser = new BoardParser();

describe("KiCad 10.99/11 footprint transform", () => {
    it("maps (transform (translate ...) (rotate ...)) onto footprint.at", () => {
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
            (footprint "Fiducial_1mm_mask2mm"
                (layer "B.Cu")
                (transform
                    (translate 100 7.5)
                    (rotate 90)
                    (scale 1 1)
                    (mirror x)
                )
            )
        )`);

        expect(board.footprints).toHaveLength(2);
        expect(board.footprints[0]?.at).toEqual({
            position: { x: 14, y: 49 },
            rotation: 0,
            unlocked: false,
        });
        expect(board.footprints[0]?.pads[0]?.at?.position).toEqual({
            x: -4,
            y: -2.25,
        });
        expect(board.footprints[0]?.properties_kicad_8[0]?.at?.position).toEqual({
            x: 0,
            y: -4.25,
        });
        expect(board.footprints[1]?.at).toEqual({
            position: { x: 100, y: 7.5 },
            rotation: 90,
            unlocked: false,
        });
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
    });

    it("defaults missing transform fields to origin and zero rotation", () => {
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
    });
});
