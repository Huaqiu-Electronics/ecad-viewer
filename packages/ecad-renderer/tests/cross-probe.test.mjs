import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
    entryPoints: ["src/cross-probe/mediator.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
});
const { createCrossProbeMediator } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

const schematic = { kind: "schematic", sheetPath: "/root" };
const board = { kind: "pcb", board: { footprints: [
    { uuid: "fp", properties: { Reference: "R1" }, path: "/sym" },
] } };

function control() {
    return {
        ids: [],
        highlighted: [],
        focused: [],
        focusHighlight() {
            this.focused.push([...this.highlighted]);
            return true;
        },
        cancelled: false,
        select(...ids) {
            this.ids = ids;
            this.onSelectionApplied?.(true);
        },
        selectedComponentIds() { return this.ids; },
        clearLocalSelection() { this.ids = []; },
        setHighlight(ids) { this.highlighted = ids; },
        cancelGesture() { this.cancelled = true; },
    };
}

function pair() {
    const mediator = createCrossProbeMediator({
        rootUuid: "root",
        complete: true,
        sheets: [{ sheetPath: "/root", document: { symbols: [
            { uuid: "sym", properties: [{ name: "Reference", text: "R1" }] },
        ] } }],
    });
    const sch = control();
    const pcb = control();
    mediator.begin(schematic).attach(sch);
    mediator.begin(board).attach(pcb);
    return { mediator, sch, pcb };
}

test("only the source owns selection, and only within its review tab", () => {
    const { sch, pcb } = pair();
    const other = pair();
    sch.select("sym", "missing");
    assert.deepEqual(pcb.highlighted, ["fp"]);
    assert.deepEqual(pcb.ids, []);
    assert.deepEqual(other.pcb.highlighted, []);
    pcb.select("fp");
    assert.deepEqual(sch.highlighted, ["sym"]);
    assert.deepEqual(sch.ids, []);
    assert.deepEqual(pcb.highlighted, []);
    pcb.select();
    assert.deepEqual(sch.highlighted, []);
});

test("a remounted target follows the latest selection and ignores obsolete mounts", () => {
    const { mediator, sch, pcb } = pair();
    pcb.select("fp");
    sch.onSelectionDisposed();
    assert.deepEqual(pcb.ids, ["fp"]);
    const pending = mediator.begin(schematic);
    const child = control();
    mediator.begin({ ...schematic, sheetPath: "/root/child" }).attach(child);
    assert.deepEqual(child.highlighted, []);
    const late = control();
    pending.attach(late);
    late.select("sym");
    pending.detach();
    assert.deepEqual(pcb.ids, ["fp"]);
    const root = control();
    mediator.begin(schematic).attach(root);
    assert.deepEqual(root.highlighted, ["sym"]);
    pcb.onSelectionDisposed();
    assert.deepEqual(root.highlighted, []);
});

test("hidden tabs cancel gestures and disposal prevents late highlights", () => {
    const { mediator, sch, pcb } = pair();
    sch.select("sym");
    mediator.clear();
    assert.ok(pcb.cancelled && sch.cancelled);
    assert.deepEqual(sch.ids, []);
    assert.deepEqual(pcb.highlighted, []);
    pcb.select("fp");
    assert.deepEqual(sch.highlighted, ["sym"]);
    mediator.dispose();
    sch.select("sym");
    assert.deepEqual(pcb.highlighted, []);
    assert.equal(mediator.begin(board), undefined);
});

test("PCB box follows current sheet first, pointer focus wins, manual navigation stays put", () => {
    const sheets = ["root", "root/a", "root/b"].map((name, i) => ({
        sheetPath: "/" + name,
        document: { symbols: [{ uuid: "s", properties: [{ name: "Reference", text: "R" + i }] }] },
    }));
    const footprints = sheets.map(({ sheetPath }, i) => ({
        uuid: "f" + i, path: sheetPath + "/s", properties: { Reference: "R" + i },
    }));
    const mediator = createCrossProbeMediator({ rootUuid: "root", complete: true, sheets });
    const pcb = control();
    mediator.begin({ kind: "pcb", board: { footprints } }).attach(pcb);
    const requests = [];
    function mount(sheetPath) {
        const view = control();
        view.focusHighlight = () => {
            requests.push("fit");
            return true;
        };
        mediator.begin({ kind: "schematic", sheetPath, onFocus: path => requests.push(path) }).attach(view);
        return view;
    }
    mount("/root");
    pcb.select("f2", "f1");
    assert.deepEqual(requests.splice(0), ["/root/a"]);
    const a = mount("/root/a");
    assert.deepEqual(a.highlighted, ["s"]);
    assert.deepEqual(requests.splice(0), ["fit", "/root/a"]);
    pcb.select("f0", "f1");
    assert.deepEqual(requests.splice(0), ["fit", "/root/a"]);
    pcb.focusFootprintId = "f2";
    pcb.select("f0", "f1", "f2");
    assert.deepEqual(requests.splice(0), ["/root/b"]);
    mount("/root/b");
    assert.deepEqual(requests.splice(0), ["fit", "/root/b"]);
    pcb.focusFootprintId = undefined;
    pcb.select("f2");
    requests.length = 0;
    mount("/root");
    assert.deepEqual(requests, []);
    assert.deepEqual(pcb.ids, ["f2"]);
    pcb.select("unmapped");
    assert.deepEqual(requests, []);
});

test("repeat a mixed box after switching instances: keep KiCad's current sheet and expose both counts", () => {
    const refs = ["RV201", "R213", "U201", "P201", "R203", "R202", "R201", "RV301"];
    const sheets = [2, 3].map(page => ({
        sheetPath: "/root/" + page,
        document: { symbols: refs.filter(ref => ref.endsWith("301") === (page === 3))
            .map(ref => ({ uuid: ref, properties: [{ name: "Reference", text: ref }] })) },
    }));
    const footprints = sheets.flatMap(sheet => sheet.document.symbols.map(({ uuid }) => ({
        uuid, path: sheet.sheetPath + "/" + uuid, properties: { Reference: uuid },
    })));
    const probe = createCrossProbeMediator({ rootUuid: "root", complete: true, sheets });
    const pcb = control();
    probe.begin({ kind: "pcb", board: { footprints } }).attach(pcb);
    let counts;
    let focus;
    function mount(sheetPath) {
        const view = control();
        probe.begin({ kind: "schematic", sheetPath, onSheets: value => { counts = [...value]; },
            onFocus: path => { focus = path; } }).attach(view);
        return view;
    }
    const first = mount("/root/2");
    pcb.select(...refs);
    assert.deepEqual(first.highlighted, refs.slice(0, 7));
    pcb.select("RV301");
    assert.equal(focus, "/root/3");
    const second = mount(focus);
    pcb.select(...refs);
    assert.equal(focus, "/root/3");
    assert.deepEqual(second.highlighted, ["RV301"]);
    assert.deepEqual(counts, [["/root/2", 7], ["/root/3", 1]]);
    assert.deepEqual(mount("/root/2").highlighted, refs.slice(0, 7));
    assert.deepEqual(pcb.ids, refs);
    probe.clear();
    assert.deepEqual(counts, []);
});

test("a later click supersedes an unfinished sheet jump and only the requested instance focuses", () => {
    const sheets = ["a", "b", "c"].map((name, index) => ({
        sheetPath: "/root/" + name,
        document: { symbols: [{ uuid: "s", properties: [{ name: "Reference", text: "R" + index }] }] },
    }));
    const footprints = sheets.map(({ sheetPath }, index) => ({
        uuid: "fp" + index, path: sheetPath + "/s", properties: { Reference: "R" + index },
    }));
    const mediator = createCrossProbeMediator({ rootUuid: "root", complete: true, sheets });
    const pcb = control();
    mediator.begin({ kind: "pcb", board: { footprints } }).attach(pcb);
    const requests = [];
    const onFocus = path => requests.push(path);
    mediator.begin({ ...schematic, sheetPath: "/root/a", onFocus }).attach(control());
    pcb.focusFootprintId = "fp1";
    pcb.select("fp1");
    pcb.focusFootprintId = "fp2";
    pcb.select("fp1", "fp2");
    assert.deepEqual(requests, ["/root/b", "/root/c"]);
    const obsolete = control();
    mediator.begin({ ...schematic, sheetPath: "/root/b", onFocus }).attach(obsolete);
    assert.deepEqual(obsolete.focused, []);
    const destination = control();
    const focused = [];
    destination.focusHighlight = id => {
        focused.push(id);
        return true;
    };
    mediator.begin({ ...schematic, sheetPath: "/root/c", onFocus }).attach(destination);
    assert.deepEqual(focused, ["s"]);
    assert.deepEqual(destination.highlighted, ["s"]);
});

test("only committed gestures position the opposite canvas, including repeated clicks", () => {
    const { mediator, sch, pcb } = pair();
    sch.select("sym", "missing");
    sch.onSelectionApplied(false);
    assert.deepEqual(pcb.focused, [["fp"]]);
    sch.select("sym");
    assert.deepEqual(pcb.focused, [["fp"], ["fp"]]);
    assert.deepEqual(sch.focused, []);
    const replacement = control();
    mediator.begin(board).attach(replacement);
    assert.deepEqual(replacement.highlighted, ["fp"]);
    assert.deepEqual(replacement.focused, []);
    replacement.select("fp");
    replacement.select("unknown");
    replacement.select();
    assert.deepEqual(sch.focused, [["sym"]]);
    assert.deepEqual(sch.highlighted, []);
});

test("late PCB mount positions only the latest selection and respects tab clear", () => {
    const { mediator, sch } = pair();
    const pending = mediator.begin(board);
    sch.select("unknown");
    sch.select("sym");
    const pcb = control();
    let notifications = 0;
    const active = mediator.begin({ ...board, onFocus() { notifications++; } });
    pending.attach(control());
    active.attach(pcb);
    assert.deepEqual(pcb.focused, [["fp"]]);
    assert.equal(notifications, 1);
    const next = mediator.begin(board);
    sch.select("sym");
    mediator.clear();
    const late = control();
    next.attach(late);
    assert.deepEqual(late.focused, []);
    assert.deepEqual(late.highlighted, []);
});

test("layout retries are cancelled on clear and a stale resize cannot move a new canvas", t => {
    const observers = [];
    const original = globalThis.ResizeObserver;
    t.after(() => {
        globalThis.ResizeObserver = original;
    });
    globalThis.ResizeObserver = class {
        constructor(callback) {
            this.retry = callback;
            observers.push(this);
        }
        observe() {}
        disconnect() {
            this.disconnected = true;
        }
    };
    const { mediator, sch } = pair();
    const pcb = control();
    const focus = pcb.focusHighlight.bind(pcb);
    pcb.focusHighlight = () => "waiting";
    mediator.begin(board).attach(pcb, {});
    sch.select("sym");
    mediator.clear();
    assert.equal(observers[0].disconnected, true);
    sch.select("sym");
    pcb.focusHighlight = focus;
    observers[0].retry();
    assert.deepEqual(pcb.focused, []);
    observers[1].retry();
    observers[1].retry();
    assert.deepEqual(pcb.focused, [["fp"]]);
    assert.equal(observers[1].disconnected, true);
});
