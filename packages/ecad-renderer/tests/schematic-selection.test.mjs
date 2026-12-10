import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const { outputFiles } = await build({
    stdin: {
        contents: `
            export { SchematicParser } from "@huaqiu/kicad-sexpr-parser";
            export { Camera2, Vec2 } from "../ecad-viewer-app/src/base/math";
            export { NullRenderer } from "../ecad-viewer-app/src/graphics/null-renderer";
            export { KicadSch } from "../ecad-viewer-app/src/kicad/schematic";
            export { default as themes } from "../ecad-viewer-app/src/kicanvas/themes";
            export { LayerSet } from "../ecad-viewer-app/src/viewers/schematic/layers";
            export { SchematicPainter } from "../ecad-viewer-app/src/viewers/schematic/painter";
            export { SchematicSelection } from "./src/schematic-selection";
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
// The viewer bundle reads `window.location` at module load.
globalThis.window ??= { location: { search: "" }, addEventListener() {}, removeEventListener() {} };
globalThis.document ??= { createElement: () => ({ getContext: () => null }) };
const { SchematicParser, Camera2, Vec2, NullRenderer, KicadSch, themes, LayerSet, SchematicPainter, SchematicSelection } =
    await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

const source = `(kicad_sch (version 20231120) (generator eeschema) (uuid "root-uuid") (paper "A4")
  (lib_symbols
    (symbol "Device:R" (pin_numbers hide) (pin_names (offset 0)) (in_bom yes) (on_board yes)
      (property "Reference" "R" (at 2.032 0 90) (effects (font (size 1.27 1.27))))
      (property "Value" "R" (at 0 0 90) (effects (font (size 1.27 1.27))))
      (symbol "R_0_1"
        (rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none))))
      (symbol "R_1_1"
        (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
        (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27))))))))
  (symbol (lib_id "Device:R") (at 100 60 0) (unit 1) (in_bom yes) (on_board yes) (dnp no) (uuid "sym-1")
    (property "Reference" "R1" (at 102.032 60 90) (effects (font (size 1.27 1.27))))
    (property "Value" "10k" (at 100 60 90) (effects (font (size 1.27 1.27))))
    (pin "1" (uuid "pin-1"))
    (pin "2" (uuid "pin-2")))
  (wire (pts (xy 100 52) (xy 100 56.19)) (stroke (width 0.1524) (type default)) (uuid "wire-1"))
  (wire (pts (xy 100 63.81) (xy 100 70)) (stroke (width 0.1524) (type default)) (uuid "wire-2"))
  (junction (at 100 63.81) (diameter 0) (uuid "junction-1"))
  (no_connect (at 100 70) (uuid "nc-1"))
  (label "VBUS" (at 110 50 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "label-1"))
  (sheet (at 150 90) (size 30 20) (uuid "sheet-1")
    (property "Sheetname" "Power" (at 150 90 0) (effects (font (size 1.27 1.27)) (justify left bottom)))
    (property "Sheetfile" "power.kicad_sch" (at 150 111 0) (effects (font (size 1.27 1.27)) (justify left top)))))
`;

/** A 2D context stand-in that records every method call in order. */
function createRecordingContext() {
    const context = { calls: [] };
    return new Proxy(context, {
        get(target, property) {
            if (property in target) return target[property];
            return (...args) => {
                target.calls.push([property, ...args]);
            };
        },
        set(target, property, value) {
            target[property] = value;
            return true;
        },
    });
}

function mountHarness(schematicSource = source, camera = new Camera2(new Vec2(400, 400), new Vec2(100, 60), 4)) {
    const original = new SchematicParser().parse(schematicSource);
    const schematic = new KicadSch("fixture.kicad_sch", original);
    const theme = themes.default.schematic;
    const layers = new LayerSet(theme);
    const painter = new SchematicPainter(new NullRenderer(), layers, theme);
    painter.paint(schematic);

    let nextFrame = 0;
    const frames = new Map();
    const host = Object.assign(new EventTarget(), {
        requestAnimationFrame(callback) {
            const id = ++nextFrame;
            frames.set(id, callback);
            return id;
        },
        cancelAnimationFrame: (id) => frames.delete(id),
    });
    // The overlay is the only surface `draw()` paints on: record its calls so
    // tests can assert what the host would actually see.
    const overlay = createRecordingContext();
    const canvas = Object.assign(new EventTarget(), {
        width: camera.viewport_size.x,
        height: camera.viewport_size.y,
        clientWidth: camera.viewport_size.x,
        clientHeight: camera.viewport_size.y,
        offsetLeft: 0,
        offsetTop: 0,
        ownerDocument: {
            defaultView: host,
            createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, remove() {}, getContext: () => overlay }),
        },
        after() {},
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        hasPointerCapture: () => true,
        setPointerCapture() {},
        releasePointerCapture() {},
    });
    const operations = [];
    const viewer = { canvas, layers, viewport: { camera }, commentModeEnabled: false, draw() {} };
    const selection = new SchematicSelection(viewer, schematic, original, painter, {
        onCommit: (operation) => operations.push(operation),
    }, true);

    const screen = (x, y) => camera.world_to_screen(new Vec2(x, y));
    const pointer = (name, x, y, target = name === "pointerdown" ? canvas : host) => {
        const at = screen(x, y);
        target.dispatchEvent(Object.assign(new Event(name), {
            isPrimary: true, button: 0, pointerId: 1, shiftKey: false,
            clientX: at.x, clientY: at.y,
        }));
    };
    const drag = (from, to, modifiers = {}) => {
        for (const [target, name, point] of [
            [canvas, "pointerdown", screen(...from)],
            [host, "pointermove", screen(...to)],
            [host, "pointerup", screen(...to)],
        ]) {
            target.dispatchEvent(Object.assign(new Event(name), {
                isPrimary: true, button: 0, pointerId: 1, shiftKey: false,
                ...modifiers, clientX: point.x, clientY: point.y,
            }));
        }
        // Browsers fire a click after pointerup; the viewer forwards it to the selection.
        selection.click(clickEvent(...to, modifiers));
        return operations.at(-1);
    };
    const clickEvent = (x, y, modifiers = {}) => {
        const at = screen(x, y);
        return { button: 0, clientX: at.x, clientY: at.y, shiftKey: false, ...modifiers };
    };
    const click = (point, modifiers = {}) => {
        selection.click(clickEvent(...point, modifiers));
        return operations.at(-1);
    };
    const escape = () => host.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    const paintOverlay = () => {
        overlay.calls.length = 0;
        selection.draw();
        return overlay.calls.map(([name]) => name);
    };
    return { layers, selection, drag, click, pointer, escape, operations, paintOverlay };
}

test("a click commits the most specific item under the pointer", () => {
    const { selection, click, operations } = mountHarness();
    try {
        assert.deepEqual(click([100, 54]).items.map((item) => item.id), ["wire-1"]);
        assert.equal(operations.at(-1).mode, "replace");
        // A junction sitting on a wire end wins over the wire.
        assert.deepEqual(click([100, 63.81]).items.map((item) => item.kind), ["sch-junction"]);
        // A no-connect marker sitting on a wire end wins over the wire too.
        assert.deepEqual(click([100, 70]).items.map((item) => item.kind), ["sch-no-connect"]);
        const label = click([110, 49.2]).items[0];
        assert.equal(label.kind, "sch-label");
        assert.equal(label.text, "VBUS");
        const symbol = click([100, 60]).items[0];
        assert.equal(symbol.kind, "sch-symbol");
        assert.equal(symbol.reference, "R1");
        assert.equal(symbol.value, "10k");
        assert.equal(symbol.data.uuid, "sym-1");
        const sheet = click([165, 100]).items[0];
        assert.equal(sheet.kind, "sch-sheet");
        assert.equal(sheet.name, "Power");
        assert.equal(sheet.sheetFile, "power.kicad_sch");
        // Empty canvas clears the selection through a replace with no items.
        assert.deepEqual(click([40, 40]), { mode: "replace", items: [] });
    } finally {
        selection.dispose();
    }
});

test("left-to-right keeps fully enclosed items, right-to-left selects touched items", () => {
    const { drag, selection } = mountHarness();
    const kinds = (operation) => operation.items.map((item) => item.kind);
    try {
        // Encloses the symbol body, its fields, and the junction, but no wire ends.
        const contained = drag([95, 55], [105, 66]);
        assert.equal(contained.mode, "replace");
        assert.deepEqual(kinds(contained).sort(), ["sch-junction", "sch-symbol"]);

        // Same rectangle drawn right-to-left crosses the wires that run through it.
        const crossing = drag([105, 66], [99, 53]);
        assert.ok(kinds(crossing).includes("sch-wire"));

        // A left-to-right box that only clips a wire does not keep it.
        assert.deepEqual(drag([98, 55], [102, 55.5]).items, []);
    } finally {
        selection.dispose();
    }
});

test("kind filters apply to clicking and box selection", () => {
    const { selection, click, drag, operations } = mountHarness();
    try {
        selection.setBoxSelectionKinds(["sch-symbol"]);
        assert.deepEqual(click([100, 54]).items, []);
        assert.deepEqual(click([100, 60]).items.map((item) => item.id), ["sym-1"]);
        assert.deepEqual(drag([95, 45], [170, 115]).items.map((item) => item.id), ["sym-1"]);

        selection.setBoxSelectionKinds(["sch-wire", "sch-label"]);
        assert.deepEqual(drag([95, 45], [170, 115]).items.map((item) => item.id).sort(), ["label-1", "wire-1", "wire-2"]);

        // An empty filter turns selection off instead of selecting everything.
        selection.setBoxSelectionKinds([]);
        const committed = operations.length;
        click([100, 60]);
        drag([95, 45], [170, 115]);
        assert.equal(operations.length, committed);
    } finally {
        selection.dispose();
    }
});

test("hidden layers stop contributing items", () => {
    const { layers, selection, click } = mountHarness();
    try {
        layers.by_name(":Label").visible = false;
        assert.deepEqual(click([110, 49.2]).items, []);
        assert.deepEqual(click([100, 54]).items.map((item) => item.id), ["wire-1"]);

        layers.by_name(":Wire").visible = false;
        assert.deepEqual(click([100, 54]).items, []);

        // A symbol stays selectable through its body layers.
        assert.deepEqual(click([100, 60]).items.map((item) => item.id), ["sym-1"]);
    } finally {
        selection.dispose();
    }
});

test("shift adds and shift+ctrl removes", () => {
    const { selection, click, drag, operations } = mountHarness();
    try {
        assert.equal(click([100, 60]).mode, "replace");
        const added = click([100, 54], { shiftKey: true });
        assert.equal(added.mode, "add");
        assert.deepEqual(added.items.map((item) => item.id), ["wire-1"]);

        const removed = click([100, 54], { shiftKey: true, ctrlKey: true });
        assert.deepEqual(removed, { mode: "remove", items: [{ kind: "sch-wire", id: "wire-1" }] });
        assert.deepEqual(drag([95, 55], [105, 66], { shiftKey: true, metaKey: true }), {
            mode: "remove",
            items: [{ kind: "sch-junction", id: "junction-1" }, { kind: "sch-symbol", id: "sym-1" }],
        });
        assert.equal(operations.length, 4);
    } finally {
        selection.dispose();
    }
});

test("Escape cancels a drag and the synthetic click that follows it is ignored", () => {
    const { selection, pointer, escape, operations, click, drag } = mountHarness();
    try {
        pointer("pointerdown", 95, 55);
        pointer("pointermove", 105, 66);
        escape();
        pointer("pointerup", 105, 66);
        assert.equal(operations.length, 0);

        // The click that trails a box drag must not replace the box selection.
        const dragged = drag([95, 55], [105, 66]);
        assert.equal(dragged.items.length, 2);
        assert.equal(operations.length, 1);
        // The next pointer-only click is treated normally again.
        assert.deepEqual(click([100, 54]).items.map((item) => item.id), ["wire-1"]);
        assert.equal(operations.length, 2);
    } finally {
        selection.dispose();
    }
});

test("selection API lists, reads, and applies items by reference", () => {
    const { selection } = mountHarness();
    try {
        const items = selection.listItems();
        assert.deepEqual(
            items.map((item) => `${item.kind}:${item.id}`),
            [
                "sch-symbol:sym-1",
                "sch-wire:wire-1",
                "sch-wire:wire-2",
                "sch-junction:junction-1",
                "sch-no-connect:nc-1",
                "sch-label:label-1",
                "sch-sheet:sheet-1",
            ],
        );
        const wire = selection.readItem({ kind: "sch-wire", id: "wire-1" });
        assert.equal(wire.data.pts.length, 2);
        assert.equal(wire.data.pts[0].y, 52);
        assert.equal(selection.readItem({ kind: "sch-wire", id: "missing" }), undefined);
        assert.equal(selection.readItem({ kind: "sch-symbol", id: "wire-1" }), undefined);

        selection.applySelection([{ kind: "sch-wire", id: "wire-2" }]);
        selection.applySelection(items.map(({ kind, id }) => ({ kind, id })));
    } finally {
        selection.dispose();
    }
});

test("a committed selection is painted instead of waiting for the host to echo it", () => {
    const { selection, click, drag, paintOverlay } = mountHarness();
    const outlines = (calls) => calls.filter((name) => name === "strokeRect").length;
    try {
        assert.equal(outlines(paintOverlay()), 0);

        click([100, 54]);
        assert.equal(outlines(paintOverlay()), 1);

        // Additive commits keep adding outlines; removing drops them again.
        click([100, 60], { shiftKey: true });
        assert.equal(outlines(paintOverlay()), 2);
        click([100, 60], { shiftKey: true, ctrlKey: true });
        assert.equal(outlines(paintOverlay()), 1);

        // A box selection replaces the whole highlight.
        drag([95, 55], [105, 66]);
        assert.equal(outlines(paintOverlay()), 2);

        // Clicking empty canvas, and an explicit empty applySelection(), clear it.
        click([40, 40]);
        assert.equal(outlines(paintOverlay()), 0);
        click([100, 54]);
        selection.applySelection([]);
        assert.equal(outlines(paintOverlay()), 0);
    } finally {
        selection.dispose();
    }
});
