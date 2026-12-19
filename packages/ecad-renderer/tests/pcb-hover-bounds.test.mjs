import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const { outputFiles } = await build({
    stdin: {
        contents: `
            export { BoardParser } from "@huaqiu/kicad-sexpr-parser";
            export { KicadPCB } from "../ecad-viewer-app/src/kicad/board";
            export { BoardBBoxVisitor } from "../ecad-viewer-app/src/kicad/board_bbox_visitor";
            export { installPcbPickingFixes } from "./src/viewer/pcb-picking-fix";
            export { Angle, BBox, Matrix3, Vec2 } from "../ecad-viewer-app/src/base/math";
        `,
        resolveDir: packageDir,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    loader: { ".glsl": "text", ".css": "text", ".svg": "text", ".kicad_wks": "text", ".js": "ts" },
    alias: { "kicad-parser": "@huaqiu/kicad-sexpr-parser" },
    write: false,
});
globalThis.window ??= { location: { search: "" }, addEventListener() {} };
const { BoardParser, KicadPCB, BoardBBoxVisitor, Angle, BBox, Matrix3, Vec2, installPcbPickingFixes } = await import(
    "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

/** One 0402 resistor at (30, 40) rotated 90°, plus a through-hole part at (80, 20). */
const source = `(kicad_pcb (version 20240108) (generator pcbnew) (general (thickness 1.6)) (paper "A4")
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (36 "B.SilkS" user "B.Silkscreen") (37 "F.SilkS" user "F.Silkscreen") (44 "F.CrtYd" user "F.Courtyard") (45 "B.CrtYd" user "B.Courtyard"))
  (net 0 "")
  (net 1 "GND")
  (footprint "Resistor_SMD:R_0402" (layer "F.Cu") (at 30 40 90) (uuid "fp-r")
    (property "Reference" "R1" (at 0 1.5 0) (layer "F.SilkS") (uuid "fp-r-ref"))
    (fp_line (start -1 -0.5) (end 1 -0.5) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (uuid "fp-r-l1"))
    (fp_line (start -1 0.5) (end 1 0.5) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (uuid "fp-r-l2"))
    (pad "1" smd roundrect (at -0.5 0 90) (size 0.6 0.5) (layers "F.Cu" "F.Paste" "F.Mask") (uuid "fp-r-p1"))
    (pad "2" smd roundrect (at 0.5 0 90) (size 0.6 0.5) (layers "F.Cu" "F.Paste" "F.Mask") (uuid "fp-r-p2")))
  (footprint "Connector:THT" (layer "F.Cu") (at 80 20 0) (uuid "fp-j")
    (property "Reference" "J1" (at 0 3 0) (layer "F.SilkS") (uuid "fp-j-ref"))
    (fp_line (start -2 -2) (end 2 -2) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (uuid "fp-j-l1"))
    (fp_line (start -2 2) (end 2 2) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (uuid "fp-j-l2"))
    (pad "1" thru_hole circle (at -1 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask") (net 1 "GND") (uuid "fp-j-p1"))
    (pad "2" thru_hole circle (at 1 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask") (uuid "fp-j-p2")))
)
`;

function mount() {
    const board = new KicadPCB("board.kicad_pcb", new BoardParser().parse(source));
    const visitor = new BoardBBoxVisitor();
    visitor.visit(board);
    return { board, visitor };
}

function expectedBounds(footprint, { includePads = true } = {}) {
    const matrix = Matrix3.translation(footprint.at.position.x, footprint.at.position.y).rotate_self(
        Angle.deg_to_rad(footprint.at.rotation),
    );
    const boxes = footprint.drawings
        .filter((drawing) => drawing.constructor.name !== "FpText")
        .map((drawing) => drawing.bbox.transform(matrix))
        .filter((box) => box.valid);
    if (includePads) {
        boxes.push(...footprint.pads.map((pad) => pad.bbox).filter((box) => box.valid));
    }
    return BBox.combine(boxes);
}

const box = (value) =>
    `[${value.x.toFixed(3)}, ${value.y.toFixed(3)}] ${value.w.toFixed(3)}x${value.h.toFixed(3)}`;

function assertClose(actual, expected, message) {
    for (const key of ["x", "y", "w", "h"]) {
        assert.ok(
            Math.abs(actual[key] - expected[key]) < 1e-6,
            `${message}: ${key} ${actual[key]} != ${expected[key]} (actual ${box(actual)}, expected ${box(expected)})`,
        );
    }
}

test("a footprint's bounding box stays on the footprint instead of spanning the board", () => {
    const { board } = mount();
    const [resistor, connector] = board.footprints;
    assert.equal(resistor.reference, "R1");
    assert.equal(connector.reference, "J1");

    const r = resistor.bbox;
    // 0402 silk is 2 x 1 mm; the pads sit 0.5 mm either side along Y after the 90° rotation.
    assert.ok(r.w < 2.5 && r.h < 2.5, `resistor bbox is too large: ${box(r)}`);
    assert.ok(r.x >= 28 && r.x + r.w <= 32, `resistor bbox left the footprint: ${box(r)}`);
    assert.ok(!r.contains_point(new Vec2(0, 0)), "resistor bbox must not reach the board origin");

    const j = connector.bbox;
    assert.ok(j.w < 6 && j.h < 6, `connector bbox is too large: ${box(j)}`);
    assert.ok(!j.contains_point(new Vec2(0, 0)), "connector bbox must not reach the board origin");
    assert.ok(j.x > 70 && j.y > 10, `connector bbox left the footprint: ${box(j)}`);
});

test("a footprint's bounding box covers its drawings and pads exactly once", () => {
    const { board } = mount();
    for (const footprint of board.footprints) {
        assertClose(footprint.bbox, expectedBounds(footprint), `${footprint.reference} bbox`);
        // Pads are already in board space; the footprint must not shift them again.
        for (const pad of footprint.pads) {
            assert.ok(footprint.bbox.contains(pad.bbox), `${footprint.reference} bbox must contain pad ${pad.number}`);
        }
    }
    // Sanity check the rotated 0402: its pads sit above and below the origin.
    const [resistor] = board.footprints;
    const padCenters = resistor.pads
        .map((pad) => ({ x: pad.bbox.x + pad.bbox.w / 2, y: pad.bbox.y + pad.bbox.h / 2 }))
        .sort((a, b) => a.y - b.y);
    assert.ok(Math.abs(padCenters[0].x - 30) < 0.01 && Math.abs(padCenters[0].y - 39.5) < 0.01, JSON.stringify(padCenters[0]));
    assert.ok(Math.abs(padCenters[1].x - 30) < 0.01 && Math.abs(padCenters[1].y - 40.5) < 0.01, JSON.stringify(padCenters[1]));
});

test("the PCB hover box for a footprint matches its bounding box", () => {
    const { board, visitor } = mount();
    const hover = visitor.interactive_items.filter((item) => item.item?.typeId === "Footprint");
    assert.equal(hover.length, board.footprints.length);
    for (const item of hover) {
        const reference = item.item.reference;
        assertClose(item.bbox, item.item.bbox, `${reference} hover box`);
        assert.ok(item.bbox.w < 6 && item.bbox.h < 6, `${reference} hover box is too large: ${box(item.bbox)}`);
        assert.ok(!item.bbox.contains_point(new Vec2(0, 0)), `${reference} hover box must not reach the board origin`);
    }
});


test("viewer picking compatibility preserves core footprint bounds and indexes pads", async () => {
    const { board } = mount();
    const footprints = Array.from(board.footprints);
    const prototype = Object.getPrototypeOf(footprints[0]);
    const getter = Object.getOwnPropertyDescriptor(prototype, "bbox").get;
    await installPcbPickingFixes({ document: board, load() {} });
    assert.equal(Object.getOwnPropertyDescriptor(prototype, "bbox").get, getter,
        "viewer compatibility must not replace the corrected core bbox getter");
    for (const footprint of footprints) {
        assertClose(footprint.bbox, expectedBounds(footprint), `${footprint.reference} viewer bbox`);
    }
    const visitor = new BoardBBoxVisitor();
    visitor.visit(board);
    const pads = visitor.interactive_items.filter(item => item.item?.typeId === "Pad");
    assert.equal(pads.length, footprints.reduce((count, fp) => count + fp.pads.length, 0));
});
