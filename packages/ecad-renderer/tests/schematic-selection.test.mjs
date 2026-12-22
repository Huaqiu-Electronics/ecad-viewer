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
            export { SchematicSelection, SchematicSelectionViewer } from "./src/schematic-selection";
            export { renderSchematic } from "./src/render";
            export { schematicPreviewController, toSchematicPreviewOperation } from "./src/schematic-preview-selection";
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
const { SchematicParser, Camera2, Vec2, NullRenderer, KicadSch, themes, LayerSet, SchematicPainter, SchematicSelection,
    renderSchematic, SchematicSelectionViewer, schematicPreviewController, toSchematicPreviewOperation } =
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

test("restore waits for layout once and ignores a superseded request", () => {
    const camera = new Camera2(new Vec2(400, 400), new Vec2(-50, -50), 4);
    const { selection, operations } = mountHarness(source, camera);
    const items = [{ kind: "sch-symbol", id: "sym-1" }];
    let focused = 0;
    selection.onRestoreFocus = () => { focused++; };
    try {
        camera.viewport_size.set(0, 0);
        selection.restoreSelection(items);
        selection.draw();
        assert.equal(focused, 0);
        camera.viewport_size.set(400, 400);
        selection.draw();
        assert.equal(focused, 1);
        assert.ok(camera.bbox.contains_point(new Vec2(100, 60)));

        camera.center.set(-50, -50);
        selection.draw();
        assert.equal(focused, 1);
        camera.viewport_size.set(0, 0);
        selection.restoreSelection(items);
        selection.applySelection([]);
        camera.viewport_size.set(400, 400);
        selection.draw();
        assert.deepEqual(camera.center, new Vec2(-50, -50));
        assert.equal(focused, 1);
        assert.deepEqual(operations, []);
    } finally {
        selection.dispose();
    }
});

test("schematic cross-probing waits for layout and does not reset a usable view", () => {
    const camera = new Camera2(new Vec2(400, 400), new Vec2(-50, -50), 2);
    const { selection, operations } = mountHarness(source, camera);
    try {
        selection.setHighlight(["sym-1"]);
        camera.viewport_size.set(0, 0);
        assert.equal(selection.focusHighlight(), "waiting");
        assert.deepEqual(camera.center, new Vec2(-50, -50));
        camera.viewport_size.set(400, 400);
        assert.equal(selection.focusHighlight(), true);
        assert.ok(camera.bbox.x < 100 && camera.bbox.x2 > 100);
        assert.ok(camera.bbox.y < 60 && camera.bbox.y2 > 60);
        camera.zoom *= 0.8;
        camera.center.x += 1;
        const zoom = camera.zoom;
        const center = camera.center.x;
        assert.equal(selection.focusHighlight(), true);
        assert.equal(camera.zoom, zoom);
        assert.ok(Math.abs(camera.center.x - center) < 1e-5);
        assert.deepEqual(operations, []);
    } finally {
        selection.dispose();
    }
});

test("keep both symbols visible and prefer the explicit symbol when space allows", () => {
    const pair = source.replace("  (wire", `
        (symbol (lib_id "Device:R") (at 200 60 0) (unit 1) (uuid "sym-2")
            (property "Reference" "R2" (at 202.032 60 90) (effects (font (size 1.27 1.27))))
            (property "Value" "10k" (at 200 60 90) (effects (font (size 1.27 1.27)))))
        (wire`);
    for (const [width, expectedCenter] of [[400, 150], [1600, 200]]) {
        const camera = new Camera2(new Vec2(width, 400), new Vec2(-100, -100), 15);
        const { selection } = mountHarness(pair, camera);
        try {
            selection.setHighlight(["sym-1", "sym-2"]);
            assert.equal(selection.focusHighlight("sym-2"), true);
            assert.ok(Math.abs(camera.center.x - expectedCenter) < 5);
            assert.ok(camera.bbox.contains_point(new Vec2(100, 60)));
            assert.ok(camera.bbox.contains_point(new Vec2(200, 60)));
            const zoom = camera.zoom;
            camera.center.set(-100, -100);
            camera.zoom = 15;
            assert.equal(selection.focusHighlight(), true);
            assert.ok(Math.abs(camera.center.x - 150) < 5);
            assert.equal(camera.zoom, zoom);
        } finally {
            selection.dispose();
        }
    }
});

/** A 2D context stand-in that records every method call in order. */
function createRecordingContext() {
    const context = { calls: [] };
    return new Proxy(context, {
        get(target, property) {
            if (property in target) {
                return target[property];
            }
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

test("hosted schematic gestures request focus once, later host updates only change highlights", () => {
    const { selection, click, drag } = mountHarness(undefined, undefined, "hosted");
    const changes = [];
    selection.onSelectionApplied = shouldFocus => changes.push([shouldFocus, selection.selectedComponentIds()]);
    try {
        const operation = click([100, 60]);
        selection.applySelection(operation.items);
        drag([95, 52], [105, 68]);
        selection.applySelection([]);
        assert.deepEqual(changes, [
            [true, ["sym-1"]],
            [false, ["sym-1"]],
            [true, ["sym-1"]],
            [false, []],
        ]);
    } finally {
        selection.dispose();
    }
});

function mountHarness(
    schematicSource = source,
    camera = new Camera2(new Vec2(400, 400), new Vec2(100, 60), 4),
    mode = "listener",
) {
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
    const dragStarts = [];
    const viewer = { canvas, layers, viewport: { camera }, commentModeEnabled: false, draw() {} };
    const selection = new SchematicSelection(viewer, schematic, original, painter, mode === "local" ? undefined : {
        onCommit(operation) {
            operations.push(operation);
            if (mode === "hosted") {
                selection.applySelection(operation.items);
            }
        },
        onDragStart: () => dragStarts.push(operations.length),
    }, true, mode !== "hosted");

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
    return { canvas, layers, schematic, selection, drag, click, pointer, escape, operations, dragStarts, paintOverlay };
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

test("the DSH bridge preserves native IDs and exposes symbol details alongside the old raw object", () => {
    const source = '(kicad_sch (version 20250114) (uuid "sheet") ' +
        '  (lib_symbols ' +
        '    (symbol "Custom_Dual" ' +
        '      (symbol "Dual_0_0" (pin power_in line (at 0 -4 90) (length 1) (name "VCC") (number "4"))) ' +
        '      (symbol "Dual_1_1" (pin output line (at 0 0 0) (length 1) (name "OUT_A") (number "1"))) ' +
        '      (symbol "Dual_2_1" (pin passive line (at 0 0 0) (length 1) (name "NORMAL") (number "7"))) ' +
        '      (symbol "Dual_2_2" (pin input line (at 0 0 0) (length 1) (name "IN_B") (number "7") ' +
        '        (alternate "CLK" output line))))) ' +
        '  (symbol (lib_name "Custom_Dual") (lib_id "Test:Dual") (at 100 60 0) (unit 2) (convert 2) (uuid "native-r1") ' +
        '    (property "Reference" "U1" (at 102 59 0)) (property "Value" "Dual IC" (at 102 61 0)) ' +
        '    (property "Footprint" "Package_SO:SOIC-8") ' +
        '    (pin "4") (pin "7" (alternate "CLK"))))';
    const { drag, dragStarts, escape, operations, pointer, schematic, selection } = mountHarness(source);
    const bridge = schematicPreviewController(selection, schematic, () => undefined);
    const ref = { kind: "schematic-symbol", id: "native-r1" };
    const expected = {
        ...ref,
        reference: "U1",
        data: {
            value: "Dual IC",
            libraryId: "Test:Dual",
            footprint: "Package_SO:SOIC-8",
            pins: [
                { number: "4", name: "VCC", electricalType: "power_in" },
                { number: "7", name: "CLK", electricalType: "output" },
            ],
        },
    };
    try {
        const selected = drag([80, 40], [125, 80]);
        assert.equal(selected.items[0].kind, "sch-symbol");
        assert.equal(selected.items[0].data.uuid, ref.id);
        assert.equal(selected.items[0].value, "Dual IC");
        assert.deepEqual(toSchematicPreviewOperation(selected, schematic, undefined),
            { mode: "replace", items: [expected] });
        assert.deepEqual(bridge.readItem(ref), expected);
        assert.deepEqual(bridge.listItems(), [expected]);

        const removed = drag([80, 40], [125, 80], { shiftKey: true, ctrlKey: true });
        assert.deepEqual(toSchematicPreviewOperation(removed, schematic, undefined), { mode: "remove", items: [ref] });
        pointer("pointerdown", 80, 40);
        pointer("pointermove", 125, 80);
        escape();
        pointer("pointerup", 125, 80);
        assert.deepEqual(dragStarts, [0, 1, 2]);
        assert.equal(operations.length, 2);
    } finally {
        selection.dispose();
    }
});

function mockSchematicMount(t) {
    const camera = new Camera2(new Vec2(400, 400), new Vec2(100, 60), 4);
    const { canvas, selection } = mountHarness(source, camera);
    selection.dispose();
    canvas.parentElement = {};

    t.mock.method(SchematicSelectionViewer.prototype, "setup", async () => {});
    t.mock.method(SchematicSelectionViewer.prototype, "load", async function (document) {
        const theme = themes.default.schematic;
        this.layers = new LayerSet(theme);
        this.painter = new SchematicPainter(new NullRenderer(), this.layers, theme);
        this.painter.paint(document);
        this.viewport = { camera };
        this.loaded.open();
    });

    return { canvas, camera };
}

test("the properties panel still receives the original symbol without a connected host", async (t) => {
    const { canvas, camera } = mockSchematicMount(t);
    canvas.ownerDocument = Object.assign(new EventTarget(), canvas.ownerDocument);
    canvas.ownerDocument.defaultView.CustomEvent = CustomEvent;
    const model = new SchematicParser().parse(source);
    const commits = [];
    const rendered = await renderSchematic(model, {
        canvas,
        selection: { delegateToHost: true, onCommit: operation => commits.push(operation) },
    });
    t.after(() => rendered.dispose());
    const pos = new Vec2(100, 60);
    const point = camera.world_to_screen(pos);
    rendered.viewer.on_click(pos, { button: 0, clientX: point.x, clientY: point.y });
    assert.equal(commits.length, 1);
    assert.strictEqual(commits[0].items[0].data, model.symbols[0]);
});

test("the 0.2.8 renderSchematic options deliver raw schematic objects to onCommit", async (t) => {
    const { canvas, camera } = mockSchematicMount(t);
    const commits = [];
    const model = new SchematicParser().parse(source);
    const rendered = await renderSchematic(model, {
        canvas,
        selection: { onCommit: (operation) => commits.push(operation) },
    });
    t.after(() => rendered.dispose());

    assert.equal(rendered.viewer.interactive, true);
    assert.strictEqual(rendered.selection.readItem({ kind: "sch-symbol", id: "sym-1" }).data, model.symbols[0]);
    const point = camera.world_to_screen(new Vec2(100, 60));
    rendered.viewer.on_click(new Vec2(100, 60), { button: 0, clientX: point.x, clientY: point.y });
    const { items, mode } = commits[0];
    assert.equal(mode, "replace");
    assert.equal(items[0].kind, "sch-symbol");
    assert.equal(items[0].value, "10k");
    assert.strictEqual(items[0].data, model.symbols[0]);
});

test("DSH symbol selection leaves the original schematic sheet click available", async (t) => {
    const { canvas, camera } = mockSchematicMount(t);
    const document = Object.assign(new EventTarget(), canvas.ownerDocument);
    document.defaultView.CustomEvent = CustomEvent;
    canvas.ownerDocument = document;

    const operations = [];
    document.addEventListener("ecad-viewer:selection-v1", ({ detail }) => {
        detail.connect({ onMount() {}, onCommit: (operation) => operations.push(operation) });
    });
    const model = new SchematicParser().parse(source);
    const rendered = await renderSchematic(model, { canvas, interactive: true });
    t.after(() => rendered.dispose());
    t.mock.method(rendered.viewer, "paint_selected", () => {});
    const sheets = [];
    rendered.viewer.addEventListener("kicanvas:select", ({ detail }) => sheets.push(detail.item?.sheetfile));
    const pointer = new Vec2(165, 100);
    const screen = camera.world_to_screen(pointer);
    rendered.viewer.on_click(pointer, { button: 0, clientX: screen.x, clientY: screen.y });
    assert.deepEqual(sheets, ["power.kicad_sch"]);
    assert.deepEqual(operations, []);
});

test("Ctrl toggles only hits and keeps untouched schematic items in one commit", () => {
    const { selection, click, drag, operations } = mountHarness();
    try {
        const ctrl = { ctrlKey: true };
        click([100, 60]);
        const added = click([100, 54], ctrl);
        assert.deepEqual(added.items.map(item => item.id), ["sym-1", "wire-1"]);
        const mixed = drag([95, 55], [105, 66], ctrl);
        assert.equal(mixed.mode, "replace");
        assert.deepEqual(mixed.items.map(item => item.id), ["wire-1", "junction-1"]);
        assert.deepEqual(click([100, 54], { metaKey: true }).items.map(item => item.id), ["junction-1"]);
        click([40, 40], ctrl);
        assert.equal(operations.length, 4);
    } finally {
        selection.dispose();
    }
});

test("Ctrl uses the latest DSH selection after the host removes a symbol", async (t) => {
    const { canvas, camera } = mockSchematicMount(t);
    const document = Object.assign(new EventTarget(), canvas.ownerDocument);
    document.defaultView.CustomEvent = CustomEvent;
    canvas.ownerDocument = document;
    let controller;
    const commits = [];
    document.addEventListener("ecad-viewer:selection-v1", ({ detail }) => {
        detail.connect({
            onMount(selection) {
                controller = selection;
            },
            onCommit(operation) {
                commits.push(operation);
                controller.applySelection(operation.items);
            },
        });
    });
    const panel = [];
    const rendered = await renderSchematic(new SchematicParser().parse(source), {
        canvas,
        interactive: true,
        selection: { delegateToHost: true, onCommit: operation => panel.push(operation) },
    });
    t.after(() => rendered.dispose());
    const pos = new Vec2(100, 60);
    const point = camera.world_to_screen(pos);
    const toggle = () => rendered.viewer.on_click(pos, {
        button: 0, clientX: point.x, clientY: point.y, ctrlKey: true,
    });
    toggle();
    controller.applySelection([]);
    toggle();
    toggle();
    assert.deepEqual(commits.map(op => op.items.map(item => item.kind)), [
        ["schematic-symbol"], ["schematic-symbol"], [],
    ]);
    assert.deepEqual(panel.map(op => op.items.map(item => item.kind)), [
        ["sch-symbol"], ["sch-symbol"], [],
    ]);
    assert.deepEqual(commits.map(op => op.mode), ["replace", "replace", "replace"]);
    const beforeRestore = panel.length;
    rendered.viewer.draw = () => {};
    controller.restoreSelection(commits[0].items);
    assert.equal(commits.length, 3);
    assert.equal(panel.length, beforeRestore);
    toggle();
    assert.deepEqual(commits[3].items, []);
    assert.deepEqual(panel[3].items, []);
});

test("schematic applies selection for cross-probing without host callbacks", () => {
    const { selection, click } = mountHarness(undefined, undefined, "local");
    const applied = [];
    selection.onSelectionApplied = () => applied.push(selection.selectedComponentIds());
    try {
        click([100, 60]);
        click([100, 60], { ctrlKey: true });
        assert.deepEqual(applied, [["sym-1"], []]);
    } finally {
        selection.dispose();
    }
});
