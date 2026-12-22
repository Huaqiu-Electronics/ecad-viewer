import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
    stdin: {
        contents: `
            export { BBox, Vec2 } from "../ecad-viewer-app/src/base/math";
            export { calculateCrossProbeFocus } from "./src/cross-probe/focus";
        `,
        resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    loader: { ".glsl": "text", ".css": "text", ".svg": "text", ".kicad_wks": "text", ".js": "ts" },
    write: false,
});
const { BBox, Vec2, calculateCrossProbeFocus } =
    await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

test("KiCad zoom profiles interpolate height in text units and clamp both endpoints", () => {
    const viewport = new BBox(-100, -50, 200, 100);
    for (const [kind, height, factor] of [
        ["pcb", 0.75, 8],
        ["pcb", 3.75, 2.75],
        ["pcb", 40, 1],
        ["schematic", 1, 16],
        ["schematic", 7.5 * 1.27, 5.25],
        ["schematic", 130, 1],
    ]) {
        const bounds = new BBox(0, 0, 1, height - 0.4);
        const result = calculateCrossProbeFocus(kind, bounds, viewport, 1);
        const ratio = height * factor / viewport.h;
        const expected = ratio >= 0.5 && ratio <= 1 ? 1 : 1 / ratio;
        assert.ok(Math.abs(result.zoom - expected) < 1e-8, kind + " " + height);
    }
});

test("wide selections fit horizontally, preserving zoom at both thresholds", () => {
    const viewport = new BBox(0, 0, 140, 300);
    for (const width of [49, 50, 75, 100, 101]) {
        const result = calculateCrossProbeFocus("pcb", new BBox(0, 0, width, 2), viewport, 2);
        const expected = width < 50 || width > 100 ? 200 / width : 2;
        assert.ok(Math.abs(result.zoom - expected) < 1e-8);
    }
});

test("centering uses the post-zoom width for horizontal and vertical insets", () => {
    const viewport = new BBox(-50, -40, 100, 80);
    const inside = calculateCrossProbeFocus("pcb", new BBox(-2, 0, 10, 4), viewport, 2);
    assert.equal(inside.zoom, 10);
    assert.deepEqual(inside.center, new Vec2(0, 0));
    const outside = calculateCrossProbeFocus("pcb", new BBox(-5, 4.2, 10, 4), viewport, 2);
    assert.deepEqual(outside.center, new Vec2(0, 6.2));
});

test("a narrow Review column fits the whole selection while retaining context", () => {
    const viewport = new BBox(0, 0, 20, 150);
    const result = calculateCrossProbeFocus("pcb", new BBox(60, 50, 40, 12), viewport, 10);
    assert.equal(result.zoom, 10 / 2.8);
    assert.deepEqual(result.center, new Vec2(80, 56));
});

test("PCB keeps the full Jetson J1 selection visible when only its right edge is clipped", () => {
    const viewport = new BBox(0, 0, 450, 707);
    const bounds = new BBox(232, 280, 321, 156);
    const result = calculateCrossProbeFocus("pcb", bounds, viewport, 1);
    assert.equal(result.zoom, 1);
    assert.deepEqual(result.center, bounds.center);
});

test("schematic centers a selection extending beyond the bottom of the viewport", () => {
    const viewport = new BBox(0, 0, 200, 200);
    const bounds = new BBox(75, 100, 50, 140);
    const result = calculateCrossProbeFocus("schematic", bounds, viewport, 1);
    assert.equal(result.zoom, 1);
    assert.deepEqual(result.center, bounds.center);
});

test("focusing a single symbol cannot push the rest of the group off screen", () => {
    const bounds = new BBox(20, 80, 140, 40);
    const symbol = new Vec2(22, 100);
    const result = calculateCrossProbeFocus("schematic", bounds, new BBox(-200, 0, 200, 200), 1, symbol);
    assert.deepEqual(result.center, bounds.center);
    const next = new BBox(result.center.x - 100, result.center.y - 100, 200, 200);
    assert.deepEqual(calculateCrossProbeFocus("schematic", bounds, next, result.zoom, symbol), result);
});

test("invalid camera or bounds do not yield a camera update", () => {
    const box = new BBox(0, 0, 15, 10);
    assert.equal(calculateCrossProbeFocus("pcb", box, new BBox(), 1), undefined);
    assert.equal(calculateCrossProbeFocus("pcb", new BBox(), box, 1), undefined);
    assert.equal(calculateCrossProbeFocus("pcb", box, box, NaN), undefined);
    assert.equal(calculateCrossProbeFocus("schematic", box, box, 1, new Vec2(1, Infinity)), undefined);
});
