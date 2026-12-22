import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import { build } from "esbuild";

// Bind the canvas refs and run its mount effects without a browser or WebGL.
const { outputFiles } = await build({
    entryPoints: ["src/viewer/KicadCanvas.tsx"],
    bundle: true,
    format: "cjs",
    platform: "node",
    external: ["react", "@huaqiu/ecad-renderer"],
    supported: { "dynamic-import": false },
    jsxFactory: "mountElement",
    write: false,
});
const component = new Script(outputFiles[0].text);

async function mount(t, kind, { focusBeforeReady = false, paired = true } = {}) {
    const container = { clientWidth: 400, clientHeight: 300 };
    const canvas = new EventTarget();
    const viewer = new EventTarget();
    let fits = 0;
    viewer.zoom_fit_top_item = () => fits++;
    const timers = [];
    const observers = new Set();
    const pages = [];
    const effects = [];
    const { promise, resolve } = Promise.withResolvers();
    let focus;
    const render = (_data, options) => {
        focus = options.onCrossProbeFocus;
        if (focusBeforeReady) {
            focus?.("/root");
        }
        return { viewer, dispose() {} };
    };
    const modules = {
        react: {
            useRef: current => ({ current }),
            useState: value => [value, () => {}],
            useEffect: effect => effects.push(effect),
        },
        "@huaqiu/ecad-renderer": { renderPcb: render, renderSchematic: render },
    };
    const module = {};
    component.runInNewContext({
        AbortController, console, module,
        require: name => modules[name],
        mountElement(tag, props) {
            if (props.ref) {
                props.ref.current = tag === "canvas" ? canvas : container;
            }
        },
        ResizeObserver: class {
            constructor(callback) { this.callback = callback; }
            observe() { observers.add(this.callback); }
            disconnect() { observers.delete(this.callback); }
        },
        window: {
            setTimeout: callback => timers.push(callback),
            clearTimeout() {},
        },
    });
    module.exports.KicadCanvas({
        kind, data: {}, crossProbe: paired ? {} : undefined, sheetPath: "/root",
        onSheetChange: (_, path) => pages.push(path),
        onReady: resolve,
    });
    const cleanup = effects.map(effect => effect());
    const unmount = () => cleanup.splice(0).forEach(off => off());
    t.after(unmount);
    await promise;
    return {
        focus, pages, unmount, timers, canvas,
        fits: () => fits,
        resize() {
            container.clientWidth += 100;
            observers.forEach(callback => callback());
        },
    };
}

test("a PCB focus during attachment survives every initial fit and resize", async (t) => {
    const board = await mount(t, "pcb", { focusBeforeReady: true });
    board.timers.forEach(fit => fit());
    board.resize();
    assert.equal(board.fits(), 0);
});

for (const kind of ["pcb", "schematic"]) {
    test(`${kind} auto-fit stops on focus and restarts on a fresh mount`, async (t) => {
        const view = await mount(t, kind);
        view.timers.shift()();
        view.resize();
        assert.equal(view.fits(), 2);
        view.focus("/root");
        view.timers.forEach(fit => fit());
        view.resize();
        assert.equal(view.fits(), 2);
        view.unmount();
        const next = await mount(t, kind);
        next.resize();
        assert.equal(next.fits(), 1);
    });
}

test("independent previews fit until the user moves the camera", async (t) => {
    const board = await mount(t, "pcb", { paired: false });
    board.resize();
    assert.equal(board.fits(), 1);
    board.canvas.dispatchEvent(new Event("wheel"));
    board.timers.forEach(fit => fit());
    board.resize();
    assert.equal(board.fits(), 1);
});

test("a disposed sheet cannot navigate the current viewer", async (t) => {
    const view = await mount(t, "schematic");
    view.focus("/root/a");
    view.unmount();
    view.focus("/root/b");
    assert.deepEqual(view.pages, ["/root/a"]);
});
