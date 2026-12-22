import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const { outputFiles } = await build({
    stdin: {
        contents: `
            export { BoardParser } from "@huaqiu/kicad-sexpr-parser";
            export { BBox, Camera2, Vec2 } from "../ecad-viewer-app/src/base/math";
            export { NullRenderer } from "../ecad-viewer-app/src/graphics/null-renderer";
            export { KicadPCB } from "../ecad-viewer-app/src/kicad/board";
            export { default as themes } from "../ecad-viewer-app/src/kicanvas/themes";
            export { LayerSet } from "../ecad-viewer-app/src/viewers/board/layers";
            export { BoardPainter } from "../ecad-viewer-app/src/viewers/board/painter";
            export { PcbSelection } from "./src/pcb-selection";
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
const { BoardParser, Camera2, Vec2, NullRenderer, KicadPCB, themes, LayerSet, BoardPainter, PcbSelection } =
    await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

const source = `(kicad_pcb (version 20240108) (generator pcbnew)
    (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user))
    (footprint "Example:Connector" (layer "F.Cu") (at 40 40 90) (uuid "fp-1")
        (fp_text reference "J1" (at 0 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.1))))
        (pad "1" smd rect (at -6 0 90) (size 2 2) (layers "F.Cu"))
        (pad "2" smd rect (at 6 0 90) (size 2 2) (layers "F.Cu"))
        (pad "3" smd circle (at 0 0) (size 2 2) (layers "B.Cu"))))`;

test("restore waits for layout once and ignores a superseded request", () => {
    const camera = new Camera2(new Vec2(400, 400), new Vec2(-50, -50), 4);
    const { selection, operations } = mountHarness(source, camera);
    const items = [{ kind: "pcb-footprint", id: "fp-1" }];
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
        assert.ok(camera.bbox.contains_point(new Vec2(40, 40)));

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

test("cross-probing fits a rotated footprint in world coordinates without selecting it", () => {
    const camera = new Camera2(new Vec2(400, 400), new Vec2(-50, -50), 4);
    const { selection, operations } = mountHarness(source, camera);
    try {
        selection.setHighlight(["fp-1"]);
        assert.equal(selection.focusHighlight(), true);
        assert.deepEqual(camera.center, new Vec2(40, 40));
        assert.ok(camera.bbox.y <= 33 && camera.bbox.y2 >= 47);
        const zoom = camera.zoom;
        assert.ok(zoom > 4);
        assert.equal(selection.focusHighlight(), true);
        assert.ok(Math.abs(camera.zoom - zoom) < 1e-5);
        assert.deepEqual(operations, []);
        assert.deepEqual(selection.selectedComponentIds(), []);
    } finally {
        selection.dispose();
    }
});

test("hosted pcb gestures request focus once, later host updates only change highlights", () => {
    const { selection, click, drag } = mountHarness(undefined, undefined, "hosted");
    const changes = [];
    selection.onSelectionApplied = shouldFocus => changes.push([shouldFocus, selection.selectedComponentIds()]);
    try {
        const operation = click([40, 34]);
        selection.applySelection(operation.items);
        drag([38, 32], [42, 48]);
        selection.applySelection([]);
        assert.deepEqual(changes, [
            [true, ["fp-1"]],
            [false, ["fp-1"]],
            [true, ["fp-1"]],
            [false, []],
        ]);
    } finally {
        selection.dispose();
    }
});

function mountHarness(
    boardSource = source,
    camera = new Camera2(new Vec2(400, 400), new Vec2(40, 40), 4),
    mode = "listener",
) {
    const original = new BoardParser().parse(boardSource);
    const board = new KicadPCB("fixture.kicad_pcb", new BoardParser().parse(boardSource));
    const theme = themes.default.board;
    const layers = new LayerSet(board, theme);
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
    const frame = (time) => {
        for (const [id, callback] of [...frames]) {
            if (frames.delete(id)) {
                callback(time);
            }
        }
    };
    const canvas = Object.assign(new EventTarget(), {
        clientWidth: camera.viewport_size.x,
        clientHeight: camera.viewport_size.y,
        ownerDocument: {
            defaultView: host,
            createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, remove() {}, getContext: () => null }),
        },
        after() {},
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        hasPointerCapture: () => true,
        setPointerCapture() {},
        releasePointerCapture() {},
    });
    const operations = [];
    const viewer = Object.assign(new EventTarget(), { canvas, layers, viewport: { camera }, commentModeEnabled: false, draw() {} });
    const painter = new BoardPainter(new NullRenderer(), layers, theme);
    const selection = new PcbSelection(viewer, board, original, painter, mode === "local" ? undefined : {
        onCommit(operation) {
            operations.push(operation);
            if (mode === "hosted") {
                selection.applySelection(operation.items);
            }
        },
    }, true, mode !== "hosted");
    const drag = (start, end, modifiers = {}) => {
        for (const [target, name, point] of [[canvas, "pointerdown", start], [host, "pointermove", end], [host, "pointerup", end]]) {
            const screen = camera.world_to_screen(new Vec2(...point));
            const event = Object.assign(new Event(name), {
                isPrimary: true,
                button: 0,
                pointerId: 1,
                shiftKey: false,
                ...modifiers,
                clientX: screen.x,
                clientY: screen.y,
            });
            target.dispatchEvent(event);
        }
        return operations.at(-1).items.map((item) => item.reference);
    };
    const pointer = (name, x, y) => {
        const target = name === "pointerdown" ? canvas : host;
        target.dispatchEvent(Object.assign(new Event(name), {
            clientX: x, clientY: y, isPrimary: true, button: 0, pointerId: 1, shiftKey: false,
        }));
    };
    const escape = () => host.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    const click = (point, modifiers = {}, options) => {
        const screen = camera.world_to_screen(new Vec2(...point));
        selection.click({ button: 0, clientX: screen.x, clientY: screen.y, ...modifiers }, options);
        return operations.at(-1);
    };
    return { board, viewer, layers, theme, drag, click, selection, pointer, escape, frame, operations };
}

test("cross-probing fits multiple footprints and includes visible painted references", () => {
    const pair = source.replace('(at 0 0) (layer "F.SilkS")', '(at 0 40) (layer "F.SilkS")')
        .slice(0, -1) + `
        (footprint "Example:Second" (layer "F.Cu") (at 20 40) (uuid "fp-2")
            (pad "1" smd circle (at 0 0) (size 2 2) (layers "F.Cu"))))`;
    const camera = new Camera2(new Vec2(240, 500), new Vec2(-50, -50), 10);
    const { board, layers, selection, theme } = mountHarness(pair, camera);
    try {
        new BoardPainter(new NullRenderer(), layers, theme).paint(board);
        selection.setHighlight(["fp-1", "fp-2"]);
        assert.equal(selection.focusHighlight(), true);
        assert.ok(camera.bbox.x <= 19 && camera.bbox.x2 >= 80);
        for (const layer of layers.fp_reference_txt_layers()) {
            layer.visible = false;
        }
        camera.center.set(-50, -50);
        assert.equal(selection.focusHighlight(), true);
        assert.equal(camera.center.x, 30);
    } finally {
        selection.dispose();
    }
});

test("right-to-left chooses a translated, rotated connector only where visible pad shapes touch the box", () => {
    const { layers, drag, selection } = mountHarness();
    try {
        layers.by_name("B.Cu").visible = false;
        assert.deepEqual(drag([40.75, 39.5], [39.25, 40.5]), []);
        assert.deepEqual(drag([40.75, 33.4], [39.25, 34.6]), ["J1"]);
        assert.deepEqual(drag([40.75, 39.5], [39.25, 40.5]), []);

        layers.by_name("B.Cu").visible = true;
        assert.deepEqual(drag([40.75, 39.5], [39.25, 40.5]), ["J1"]);
        assert.deepEqual(drag([44, 40.8], [40.8, 41.3]), []);
        assert.deepEqual(drag([44, 39.5], [41, 40.5]), ["J1"]);
    } finally {
        selection.dispose();
    }
});

test("left-to-right must enclose the full footprint when only one of its layers is visible", () => {
    const { layers, drag, selection } = mountHarness();
    try {
        layers.by_name("F.Cu").visible = false;
        assert.deepEqual(drag([38.5, 38.5], [41.5, 41.5]), []);
        assert.deepEqual(drag([38, 32], [42, 48]), ["J1"]);

        layers.by_name("B.Cu").visible = false;
        assert.deepEqual(drag([38, 32], [42, 48]), []);
    } finally {
        selection.dispose();
    }
});

test("trapezoid pads use the drawn copper for containment and crossing", () => {
    const board = `(kicad_pcb (version 20240108)
        (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
        (footprint "Example:Trapezoid" (layer "F.Cu") (at 40 40) (uuid "fp-1")
            (fp_text reference "J1" (at 0 0) (layer "F.SilkS") (effects (font (size 1 1))))
            (pad "1" smd trapezoid (at 0 0) (size 2 2) (rect_delta 2 0) (layers "F.Cu"))))`;
    const { drag, selection } = mountHarness(board);
    try {
        for (const kind of ["pcb-footprint", "pcb-pad"]) {
            selection.setBoxSelectionKinds([kind]);
            assert.deepEqual({
                incomplete: drag([38.8, 38.7], [41.2, 41.2]),
                enclosed: drag([38.8, 37.8], [41.2, 42.2]),
                protrudingCopper: drag([39.8, 41.25], [38.5, 42.5]),
                emptyCorner: drag([41.5, 41.25], [40, 42.5]),
            }, { incomplete: [], enclosed: ["J1"], protrudingCopper: ["J1"], emptyCorner: [] }, kind);
        }
    } finally {
        selection.dispose();
    }
});

test("edge pan keeps the starting board point and selects newly revealed footprints", () => {
    const board = `(kicad_pcb (version 20240108) (generator pcbnew)
        (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
        (footprint "Test" (layer "F.Cu") (uuid "initial") (at 120 70)
            (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu")))
        (footprint "Test" (layer "F.Cu") (uuid "revealed") (at 250 70)
            (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu"))))`;
    const camera = new Camera2(new Vec2(200, 120), new Vec2(100, 60), 1);
    const { selection, pointer, escape, frame, operations } = mountHarness(board, camera);
    try {
        pointer("pointerdown", 90, 50);
        pointer("pointermove", 197, 90);
        for (let step = 0; step < 24; step++) {
            frame(step * 16);
        }
        assert.ok(camera.center.x > 155);
        pointer("pointerup", 197, 90);
        assert.deepEqual(operations.at(-1)?.items.map((item) => item.id), ["initial", "revealed"]);
        const releasedAt = camera.center.x;
        frame(800);
        assert.equal(camera.center.x, releasedAt);

        pointer("pointerdown", 90, 50);
        pointer("pointermove", 197, 90);
        frame(1000);
        frame(1016);
        escape();
        const cancelledAt = camera.center.x;
        frame(1032);
        pointer("pointerup", 197, 90);
        assert.equal(camera.center.x, cancelledAt);
        assert.equal(operations.length, 1);
    } finally {
        selection.dispose();
    }
});

test("left-to-right ignores user-layer annotation drawings on a sided footprint", () => {
    const board = `(kicad_pcb (version 20240108) (generator pcbnew)
        (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (36 "Dwgs.User" user))
        (footprint "Test" (layer "F.Cu") (uuid "with-annotation") (at 40 40)
            (fp_text reference "J1" (at 0 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.1))))
            (fp_line (start 10 -2) (end 20 -2) (stroke (width 0.2) (type solid)) (layer "Dwgs.User"))
            (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu"))))`;
    const { drag, selection } = mountHarness(board);
    try {
        assert.deepEqual(drag([38.5, 38.5], [41.5, 41.5]), ["J1"]);
        assert.deepEqual(drag([35, 35], [40.75, 45]), []);
    } finally {
        selection.dispose();
    }
});


test("box filters select tracks, a footprint pad and a via as independent objects", () => {
    const board = `(kicad_pcb (version 20240108) (generator pcbnew)
        (layers (0 "F.Cu" signal) (1 "In1.Cu" signal) (31 "B.Cu" signal))
        (footprint "Example:Connector" (layer "F.Cu") (at 40 40 90) (uuid "fp-1")
            (fp_text reference "J1" (at 0 0) (layer "F.Cu") (effects (font (size 1 1) (thickness 0.1))))
            (pad "1" smd rect (at 0 4 90) (size 2 2) (layers "F.Cu") (uuid "pad-1")))
        (net 1 "GND")
        (segment (start 45 38) (end 48 38) (width 0.6) (layer "In1.Cu") (net 1) (uuid "track-1"))
        (arc (start 45 47) (mid 46.5 48.5) (end 48 47) (width 0.6) (layer "In1.Cu") (net 0) (uuid "arc-1"))
        (via (at 46 42) (size 1.2) (drill 0.5) (layers "F.Cu" "B.Cu") (net 1) (uuid "via-1")))`;
    const { layers, drag, click, selection, operations } = mountHarness(board);
    const items = () => operations.at(-1).items;
    try {
        drag([34, 34], [50, 50]);
        assert.deepEqual(items().map(item => item.kind), ["pcb-footprint"]);

        selection.setClickSelectionKinds(["pcb-footprint"]);
        selection.setBoxSelectionKinds(["pcb-track", "pcb-pad", "pcb-via"]);
        assert.deepEqual(click([44, 40]).items.map(item => item.kind), ["pcb-footprint"]);
        selection.setClickSelectionKinds(["pcb-track", "pcb-pad", "pcb-via"]);
        drag([34, 34], [50, 50]);
        assert.deepEqual(items().map(item => item.kind).sort(), ["pcb-pad", "pcb-track", "pcb-track", "pcb-via"]);
        const pad = items().find(item => item.kind === "pcb-pad");
        assert.equal(pad.reference, "J1");
        assert.equal(pad.footprintId, "fp-1");
        assert.equal(pad.id, "fp-1/pad-1");
        assert.equal(pad.data.number, "1");
        assert.equal(selection.readItem(pad), pad);
        const padStart = [44.7, 39.3];
        const padEnd = [43.3, 40.7];
        drag(padStart, padEnd);
        assert.deepEqual(items(), [pad]);
        drag([46.5, 37.5], [45.5, 38.5]);
        assert.deepEqual(items().map(({ id, netName, data }) => [id, netName, data.net]), [["track-1", "GND", 1]]);
        drag([47.1, 47.6], [45.9, 49.1]);
        assert.deepEqual(items().map(({ id, netName, data }) => [id, netName, data.net]), [["arc-1", undefined, 0]]);
        drag([46.5, 41.5], [45.5, 42.5]);
        assert.deepEqual(items().map(item => item.id), ["via-1"]);

        assert.deepEqual(click([44, 40]).items, [pad]);
        assert.deepEqual(click([46, 42]).items.map(({ id, netName, data }) => [id, netName, data.net]), [["via-1", "GND", 1]]);
        assert.deepEqual(click([46.5, 48.5]).items.map(item => item.id), ["arc-1"]);
        selection.setBoxSelectionKinds(["pcb-track"]);
        assert.deepEqual(click([44, 40]).items, [pad]);
        selection.setClickSelectionKinds(["pcb-track"]);
        const clicked = click([46, 38]);
        assert.equal(clicked.mode, "replace");
        assert.deepEqual(clicked.items.map(item => item.id), ["track-1"]);
        assert.deepEqual(click([46.5, 47.05]).items, []);
        assert.deepEqual(click([46, 38], { ctrlKey: true, shiftKey: true }), {
            mode: "remove", items: [{ kind: "pcb-track", id: "track-1" }],
        });
        drag([46.5, 37.5], [45.5, 38.5], { ctrlKey: true, shiftKey: true });
        assert.deepEqual(operations.at(-1), {
            mode: "remove", items: [{ kind: "pcb-track", id: "track-1" }],
        });
        layers.by_name("In1.Cu").visible = false;
        assert.deepEqual(click([46, 38]).items, []);
        selection.setBoxSelectionKinds(["pcb-track", "pcb-pad", "pcb-via"]);
        drag([46.5, 37.5], [45.5, 38.5]);
        assert.deepEqual(items(), []);
        drag([34, 34], [50, 50]);
        assert.deepEqual(items().map(item => item.kind).sort(), ["pcb-pad", "pcb-via"]);
    } finally {
        selection.dispose();
    }
});


test("right-to-left uses the current layer table after the Viewer reloads it", () => {
    const { board, viewer, layers, theme, drag, selection } = mountHarness();
    try {
        const replacement = new LayerSet(board, theme);
        layers.by_name = () => undefined;
        viewer.layers = replacement;
        assert.deepEqual(drag([40.75, 33.4], [39.25, 34.6]), ["J1"]);
    } finally {
        selection.dispose();
    }
});
test("a filtered PCB click reports the same object to the preview and selection consumers", () => {
    const source = `(kicad_pcb (version 20240108) (generator pcbnew)
        (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
        (net 1 "GND")
        (segment (start 38 40) (end 42 40) (width 0.6) (layer "F.Cu") (net 1) (uuid "track"))
        (via (at 40 40) (size 1.2) (drill 0.5) (layers "F.Cu" "B.Cu") (net 1) (uuid "via")))`;
    const { click, selection, viewer, operations } = mountHarness(source);
    const inspected = [];
    viewer.addEventListener("kicanvas:select", (event) => inspected.push(event.detail.item?.uuid));
    const options = { notifySelection: true };
    try {
        selection.setBoxSelectionKinds(["pcb-track"]);
        assert.equal(click([40, 40]).items[0].id, "track");
        selection.setBoxSelectionKinds(["pcb-via"]);
        assert.equal(click([40, 40]).items[0].id, "via");

        selection.setBoxSelectionKinds(["pcb-track"]);
        selection.setClickSelectionKinds(["pcb-track"]);
        assert.equal(click([40, 40], {}, options).items[0].id, "track");
        selection.setClickSelectionKinds(["pcb-via"]);
        assert.equal(click([40, 40], {}, options).items[0].id, "via");
        const priorLength = operations.length;
        click([38, 40], {}, { ...options, canClear: () => false });
        assert.equal(operations.length, priorLength);
        assert.deepEqual(inspected, ["track", "via"]);
    } finally {
        selection.dispose();
    }
});
test("Ctrl click and box toggle footprints once without selecting passive highlights", () => {
    const { selection, click, drag, operations } = mountHarness();
    try {
        const ctrl = { ctrlKey: true };
        selection.setHighlight(["fp-1"]);
        assert.deepEqual(click([40, 34], ctrl).items.map(item => item.id), ["fp-1"]);
        click([20, 20], ctrl);
        assert.equal(operations.length, 1);
        assert.deepEqual(click([40, 34], ctrl), { mode: "replace", items: [] });
        assert.deepEqual(drag([38, 32], [42, 48], ctrl), ["J1"]);
        assert.deepEqual(drag([42, 48], [38, 32], ctrl), []);
        assert.equal(operations.length, 4);
    } finally {
        selection.dispose();
    }
});

test("pcb applies selection for cross-probing without host callbacks", () => {
    const { selection, click } = mountHarness(undefined, undefined, "local");
    const applied = [];
    selection.onSelectionApplied = () => applied.push(selection.selectedComponentIds());
    try {
        click([40, 34]);
        click([40, 34], { ctrlKey: true });
        assert.deepEqual(applied, [["fp-1"], []]);
    } finally {
        selection.dispose();
    }
});
