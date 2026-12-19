import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

globalThis.window = { location: { search: "" } };

test("complete viewer is exported from the existing package root", async () => {
    const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url)));
    assert.equal(manifest.exports["./viewer"], undefined);
    assert.ok(manifest.exports["."]);
    const api = await import("../dist/index.js");
    assert.equal(typeof api.EcadViewer, "function");
    assert.equal(typeof api.renderPcb, "function");
});

test("components expose reusable display primitives", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const ui = await import("../dist/index.js");
    for (const name of [
        "EcadViewer",
        "KicadCanvas",
        "PcbLeftPanel",
        "PropertiesPanel",
        "HierarchyTree",
    ]) {
        assert.equal(typeof ui[name], "function");
    }
    const html = renderToStaticMarkup(
        createElement(ui.PropertiesPanel, {
            selectedItem: { typeId: "Pad", number: "7", net: 1 },
        }),
    );
    assert.match(html, /Pad/);
    assert.match(html, /7/);
    assert.match(ui.ecadStyles, /\.ecad-root/);
});

test("network filters stay local to each viewer and release their subscriptions", async () => {
    const { applyNetFilter, currentNetFilter, subscribeNetFilter } =
        await import("../dist/index.js");
    const make = () => ({
        board: {},
        painter: { filter_net: null, paint() {} },
        layers: { in_display_order: () => [] },
        draw() {},
    });
    const first = make();
    const second = make();
    const changes = [];
    const off = subscribeNetFilter(first, (net) => changes.push(net));
    assert.equal(applyNetFilter(first, 2), true);
    assert.equal(currentNetFilter(first), 2);
    assert.equal(currentNetFilter(second), null);
    assert.deepEqual(changes, [2]);
    assert.equal(applyNetFilter(first, 2), false);
    off();
    applyNetFilter(first, null);
    assert.deepEqual(changes, [2]);
});

test("complete viewer includes its panels and canvas without consumer assembly", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { EcadViewer } = await import("../dist/index.js");
    const html = renderToStaticMarkup(
        createElement(EcadViewer, { kind: "pcb", data: {} }),
    );
    assert.match(html, /ecad-root-canvas/);
    assert.match(html, /ecad-canvas-surface/);
    assert.match(html, /ecad-drawer-toggle/);
    assert.match(html, /<style>/);
});
