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
    assert.deepEqual(drawn, [[1, 1], [0, 0], [3, 3]]);
});

