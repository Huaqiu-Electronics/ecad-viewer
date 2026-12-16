import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/cross-probe/matching.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
});
const { createProbeIndex } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

function symbol(uuid, text, unit = 1) {
    return { uuid, properties: [{ name: "Reference", text }], unit, lib_id: "Device:Part" };
}

function footprint(uuid, Reference, path) {
    return { uuid, properties: { Reference }, path };
}

function index(symbols, footprints, complete = true) {
    const sheets = [{ sheetPath: "/root", document: { symbols } }];
    return createProbeIndex({ rootUuid: "root", sheets, complete }, { footprints });
}

test("root and reused sheets resolve the complete path, not the last UUID", () => {
    const shared = symbol("s", "Q201");
    shared.instances = { projects: [{ paths: [
        { path: "/root/a", reference: "Q201" },
        { path: "/root/b/sub", reference: "Q301" },
        { path: "/other/a", reference: "Q401" },
    ] }] };
    const document = { symbols: [shared] };
    const sheets = [
        { sheetPath: "/root", document: { symbols: [symbol("c", "C104")] } },
        { sheetPath: "/root/a", document },
        { sheetPath: "/root/b/sub", document },
    ];
    const footprints = [
        footprint("cap", "C104", "/c"),
        footprint("left", "Q201", "/a/s"),
        footprint("right", "Q301", "/root/b/sub/s"),
    ];
    const probe = createProbeIndex({ sheets, rootUuid: "root", complete: true }, { footprints });
    assert.deepEqual(probe.toPcb("/root", ["c", "s", "c"]), ["cap"]);
    assert.deepEqual(probe.toPcb("/root/a", ["s"]), ["left"]);
    assert.deepEqual(probe.toPcb("/root/b/sub", ["s"]), ["right"]);
    assert.deepEqual(probe.toSchematic("/root/a", ["right"]), []);
    assert.deepEqual(probe.toSchematic("/root/b/sub", ["right", "right"]), ["s"]);
});

test("legacy root instance table and KiCad 7 and 8 footprint annotations", () => {
    const sheets = [
        { sheetPath: "/root", document: { symbol_instances: [{ path: "/a/s", reference: "R2" }] } },
        { sheetPath: "/root/a", document: { symbols: [symbol("s", "R1"), symbol("c", "C1")] } },
    ];
    const footprints = [
        { tstamp: "old", path: "/a/s", fp_texts: [{ type: "reference", text: "R2" }] },
        { uuid: "new", path: "/a/c", properties_kicad_8: [{ name: "Reference", value: "C1" }] },
    ];
    const probe = createProbeIndex({ sheets, rootUuid: "root", complete: true }, { footprints });
    assert.deepEqual(probe.toPcb("/root/a", ["s", "c"]), ["old", "new"]);
});

test("reference fallback requires a missing link, a complete project and a unique annotated reference", () => {
    const symbols = [symbol("", " R01 "), symbol("r", "R1"), symbol("u", "U?")];
    const footprints = [footprint("first", "R01"), footprint("second", "R1", "/r"), footprint("unset", "U?")];
    assert.deepEqual(index(symbols, footprints).toPcb("/", ["@index:0", "r", "u"]), ["first", "second"]);
    assert.deepEqual(index(symbols, footprints, false).toPcb("/", ["@index:0", "r"]), ["second"]);
    assert.deepEqual(index([...symbols, symbol("other", "R01")], footprints).toSchematic("/", ["first"]), []);
    assert.deepEqual(index(symbols, [...footprints, footprint("duplicate", "R01")]).toPcb("/", ["@index:0"]), []);
});

test("conflicts, damaged links and ambiguous identities never fall back to a matching annotation", () => {
    const symbols = [symbol("r", "R1"), symbol("c", "C1")];
    for (const path of ["/c", "/foreign/r", "/unknown", "//r", "r"]) {
        const probe = index(symbols, [footprint("f", "R1", path)]);
        assert.deepEqual(probe.toPcb("/", ["r", "c"]), []);
        assert.deepEqual(probe.toSchematic("/", ["f"]), []);
    }
    const duplicate = index(symbols, [footprint("f", "R1", "/r"), footprint("f", "C1", "/c")]);
    assert.deepEqual(duplicate.toSchematic("/", ["f"]), []);
    const conflict = index(symbols, [footprint("f", "R1", "/c"), footprint("g", "C1")]);
    assert.deepEqual(conflict.toSchematic("/", ["f", "g"]), []);
});

test("a verified multi-unit part expands only on the active sheet; duplicate units keep just the exact match", () => {
    const lib_symbols = [{ name: "Device:Part", children: [1, 2, 3].map((unit) => ({ name: "Part_" + unit + "_1" })) }];
    const other = symbol("c", "U1", 3);
    const sheets = [
        { sheetPath: "/root", document: { lib_symbols, symbols: [symbol("a", "U1"), symbol("b", "U1", 2)] } },
        { sheetPath: "/root/child", document: { lib_symbols, symbols: [other] } },
    ];
    const project = { sheets, rootUuid: "root", complete: true };
    const board = { footprints: [footprint("f", "U1", "/a")] };
    const probe = createProbeIndex(project, board);
    assert.deepEqual(probe.toPcb("/", ["b", "a"]), ["f"]);
    assert.deepEqual(probe.toPcb("/root/child", ["c"]), ["f"]);
    assert.deepEqual(probe.toSchematic("/", ["f"]), ["a", "b"]);
    assert.deepEqual(probe.toSchematic("/root/child", ["f"]), ["c"]);
    other.unit = 2;
    const conflicting = createProbeIndex(project, board);
    assert.deepEqual(conflicting.toSchematic("/", ["f"]), ["a"]);
    assert.deepEqual(conflicting.toPcb("/root/child", ["c"]), []);
});

test("unresolved instance annotations disable fallback but preserve independent exact links", () => {
    const missing = symbol("shared", "R2");
    missing.instances = { projects: [{ paths: [{ path: "/foreign", reference: "R1" }] }] };
    const symbols = [missing, symbol("r", "R1"), symbol("c", "C1"), { ...symbol("d", "D1"), on_board: false }];
    const probe = index(symbols, [footprint("f", "R1"), footprint("g", "C1", "/c"), footprint("h", "D1", "/d")]);
    assert.deepEqual(probe.toPcb("/", ["r", "c", "d"]), ["g"]);
});
