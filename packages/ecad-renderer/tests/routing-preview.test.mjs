import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
    stdin: {
        contents: [
            'export { BoardParser } from "@huaqiu/kicad-sexpr-parser";',
            'export { renderPcb } from "./src/render";',
            'export { RoutingBoardViewer } from "./src/routing-preview";',
            'export { Camera2, Vec2 } from "../ecad-viewer-app/src/base/math";',
            'export { NullRenderer } from "../ecad-viewer-app/src/graphics/null-renderer";',
            'export { BoardPainter } from "../ecad-viewer-app/src/viewers/board/painter";',
            'export { LayerSet } from "../ecad-viewer-app/src/viewers/board/layers";',
            'export { default as themes } from "../ecad-viewer-app/src/kicanvas/themes";',
        ].join("\n"),
        resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    loader: { ".glsl": "text", ".css": "text", ".svg": "text", ".kicad_wks": "text", ".js": "ts" },
    alias: { "kicad-parser": "@huaqiu/kicad-sexpr-parser" },
    write: false,
});

test("ordinary PCB previews tolerate incomplete vias and routing only indexes valid vias", async (t) => {
    globalThis.window = { location: { search: "" } };
    t.after(() => {
        delete globalThis.window;
    });

    const { BoardParser, renderPcb, RoutingBoardViewer } = await import(
        "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
    );
    // Replace the WebGL lifecycle while exercising the actual public mount and routing code.
    t.mock.method(RoutingBoardViewer.prototype, "setup", async () => {});
    t.mock.method(RoutingBoardViewer.prototype, "load", async function (board) {
        this.document = board;
        this.loaded.open();
    });

    const layers = ["F.Cu", "B.Cu"];
    const board = new BoardParser().parse(
        '(kicad_pcb (version 20240108) (layers (0 "F.Cu" signal) (31 "B.Cu" signal))' +
        ' (via (at 1 1) (size 0.8) (drill 0.4))' +
        ' (via (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu"))' +
        ' (via (at 2 2) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu")))',
    );

    const drawn = [];
    let overlay;
    const ctx = {
        resetTransform() {}, clearRect() {}, setTransform() {}, beginPath() {}, fill() {},
        arc(x, y) {
            drawn.push([x, y]);
        },
    };
    const canvas = Object.assign(new EventTarget(), {
        parentElement: {},
        width: 100,
        height: 100,
        clientWidth: 100,
        clientHeight: 100,
        ownerDocument: {
            createElement: () => ({ style: {}, setAttribute() {}, remove() {}, getContext: () => ctx }),
        },
        after(node) {
            overlay = node;
        },
    });

    const rendered = await renderPcb(board, { canvas });
    t.after(() => rendered.dispose());
    assert.equal(overlay, undefined);
    assert.equal(rendered.viewer.board.vias.length, 3);

    // Stub the base Viewer draw, then invoke the routing layer's own draw path.
    const prototype = Object.getPrototypeOf(RoutingBoardViewer.prototype);
    t.mock.method(prototype, "on_draw", () => {});
    rendered.viewer.viewport = { camera: { world_to_screen: (point) => point } };
    rendered.viewer.layers = {
        *in_display_order() {
            yield { name: "F.Cu", visible: true, color: { to_css: () => "red" } };
        },
    };
    t.mock.method(rendered.viewer, "draw", () => rendered.viewer.on_draw());

    rendered.routing.setSnapshot({
        traces: [],
        vias: [[1, 1], [0, 0], [2, 2], [3, 3]].map(([x, y]) => ({
            position: { x, y },
            diameter: 0.8,
            layers,
        })),
    });
    assert.ok(overlay);
    assert.match(overlay.style.cssText, /background:transparent/);
    assert.deepEqual(drawn, [[1, 1], [0, 0], [3, 3]]);
});

test("rendering a PCB without selection preserves the caller's footprint properties", async (t) => {
    globalThis.window = { location: { search: "" } };
    t.after(() => { delete globalThis.window; });
    const { BoardParser, renderPcb, RoutingBoardViewer } = await import(
        "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
    );
    t.mock.method(RoutingBoardViewer.prototype, "setup", async () => {});
    t.mock.method(RoutingBoardViewer.prototype, "load", async function (board) {
        this.document = board;
        this.loaded.open();
    });

    const board = new BoardParser().parse(
        '(kicad_pcb (version 20240108) (layers (0 "F.Cu" signal))' +
        ' (footprint "Test:R" (layer "F.Cu") (at 10 10)' +
        ' (property "Reference" "R1") (property "Value" "10k")))',
    );
    const canvas = Object.assign(new EventTarget(), { parentElement: {}, ownerDocument: {} });
    board.footprints[0].properties = { Reference: "R1", Value: "10k" };
    const result = await renderPcb(board, { canvas });
    t.after(() => result.dispose());

    assert.equal(result.viewer.board.footprints[0].reference, "R1");
    assert.equal(board.footprints[0].properties.Reference, "R1");
    assert.equal(board.footprints[0].properties.Value, "10k");
});

test("a failed PCB mount disposes the partly initialized viewer", async (t) => {
    globalThis.window = { location: { search: "" } };
    t.after(() => { delete globalThis.window; });
    const { BoardParser, renderPcb, RoutingBoardViewer } = await import(
        "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
    );
    const failure = new Error("PCB load failed");
    let disposed = 0;
    t.mock.method(RoutingBoardViewer.prototype, "setup", async () => {});
    t.mock.method(RoutingBoardViewer.prototype, "load", async () => { throw failure; });
    t.mock.method(RoutingBoardViewer.prototype, "dispose", () => { disposed++; });

    const board = new BoardParser().parse('(kicad_pcb (version 20240108))');
    const canvas = Object.assign(new EventTarget(), { parentElement: {}, ownerDocument: {} });
    await assert.rejects(renderPcb(board, { canvas }), (error) => error === failure);
    assert.equal(disposed, 1);
});

test("a PCB track outside the DSH filter still sends the original inspection event", async (t) => {
    globalThis.window = { location: { search: "" } };
    t.after(() => { delete globalThis.window; });
    const {
        BoardParser, renderPcb, RoutingBoardViewer, Camera2, Vec2, NullRenderer, BoardPainter, LayerSet, themes,
    } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

    const host = Object.assign(new EventTarget(), {
        CustomEvent,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame() {},
    });
    const ownerDocument = Object.assign(new EventTarget(), {
        defaultView: host,
        createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, remove() {} }),
    });
    const canvas = Object.assign(new EventTarget(), {
        parentElement: {},
        ownerDocument,
        after() {},
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
    });
    const camera = new Camera2(new Vec2(400, 400), new Vec2(40, 40), 4);
    t.mock.method(RoutingBoardViewer.prototype, "setup", async () => {});
    t.mock.method(RoutingBoardViewer.prototype, "load", async function (board) {
        const theme = themes.default.board;
        this.document = board;
        this.layers = new LayerSet(board, theme);
        this.viewport = { camera };
        this.painter = new BoardPainter(new NullRenderer(), this.layers, theme);
        this.loaded.open();
    });
    const commits = [];
    ownerDocument.addEventListener("ecad-viewer:selection-v1", ({ detail }) => {
        detail.connect({ onMount() {}, onCommit: (operation) => commits.push(operation) });
    });
    const board = new BoardParser().parse(
        '(kicad_pcb (version 20240108) (layers (0 "F.Cu" signal))' +
        ' (segment (start 38 40) (end 42 40) (width 0.6) (layer "F.Cu") (uuid "track-1"))' +
        ' (footprint "Test:R" (layer "F.Cu") (at 50 50) (uuid "fp-1")' +
        ' (property "Reference" "R1")' +
        ' (pad "1" smd circle (at 0 0) (size 1 1) (layers "F.Cu") (uuid "pad-1"))))',
    );
    const { viewer, selection, dispose } = await renderPcb(board, { canvas });
    t.after(dispose);
    t.mock.method(viewer, "find_items_under_pos", (point) => {
        const item = point.x < 45 ? viewer.board.segments[0] : viewer.board.footprints[0].pads[0];
        return [{ item }];
    });
    const inspected = [];
    viewer.addEventListener("kicanvas:select", ({ detail }) => inspected.push(detail.item));
    const point = new Vec2(40, 40);
    const screen = camera.world_to_screen(point);
    const click = { button: 0, clientX: screen.x, clientY: screen.y };

    viewer.on_click(point, click);
    const track = viewer.board.segments[0];
    assert.deepEqual(inspected, [track]);
    assert.deepEqual(commits, []);

    selection.setClickSelectionKinds(["pcb-track"]);
    viewer.on_click(point, click);
    assert.deepEqual(inspected, [track, track]);
    assert.deepEqual(commits.map(({ items }) => items.map(({ id }) => id)), [["track-1"]]);

    selection.setClickSelectionKinds(["pcb-footprint"]);
    const pad = new Vec2(50, 50);
    const padScreen = camera.world_to_screen(pad);
    viewer.on_click(pad, { ...click, clientX: padScreen.x, clientY: padScreen.y });
    assert.deepEqual(inspected, [track, track, viewer.board.footprints[0].pads[0]]);
    assert.deepEqual(commits.at(-1).items.map(({ kind, id }) => ({ kind, id })),
        [{ kind: "pcb-footprint", id: "fp-1" }]);
});
