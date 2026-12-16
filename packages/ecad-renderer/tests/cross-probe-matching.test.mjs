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
const { createProbeIndex, toPcb, toSchematic } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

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
    assert.deepEqual(toPcb(probe, "/root", ["c", "s", "c"]), ["cap"]);
    assert.deepEqual(toPcb(probe, "/root/a", ["s"]), ["left"]);
    assert.deepEqual(toPcb(probe, "/root/b/sub", ["s"]), ["right"]);
    assert.deepEqual(toSchematic(probe, "/root/a", ["right"]), []);
    assert.deepEqual(toSchematic(probe, "/root/b/sub", ["right", "right"]), ["s"]);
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
    assert.deepEqual(toPcb(probe, "/root/a", ["s", "c"]), ["old", "new"]);
});

test("reference fallback requires a missing link, a complete project and a unique annotated reference", () => {
    const symbols = [symbol("", " R01 "), symbol("r", "R1"), symbol("u", "U?")];
    const footprints = [footprint("first", "R01"), footprint("second", "R1", "/r"), footprint("unset", "U?")];
    assert.deepEqual(toPcb(index(symbols, footprints), "/", ["@index:0", "r", "u"]), ["first", "second"]);
    assert.deepEqual(toPcb(index(symbols, footprints, false), "/", ["@index:0", "r"]), ["second"]);
    assert.deepEqual(toSchematic(index([...symbols, symbol("other", "R01")], footprints), "/", ["first"]), []);
    assert.deepEqual(toPcb(index(symbols, [...footprints, footprint("duplicate", "R01")]), "/", ["@index:0"]), []);
});

test("conflicts, damaged links and ambiguous identities never fall back to a matching annotation", () => {
    const symbols = [symbol("r", "R1"), symbol("c", "C1")];
    for (const path of ["/c", "/foreign/r", "/unknown", "//r", "r"]) {
        const probe = index(symbols, [footprint("f", "R1", path)]);
        assert.deepEqual(toPcb(probe, "/", ["r", "c"]), []);
        assert.deepEqual(toSchematic(probe, "/", ["f"]), []);
    }
    const duplicate = index(symbols, [footprint("f", "R1", "/r"), footprint("f", "C1", "/c")]);
    assert.deepEqual(toSchematic(duplicate, "/", ["f"]), []);
    const conflict = index(symbols, [footprint("f", "R1", "/c"), footprint("g", "C1")]);
    assert.deepEqual(toSchematic(conflict, "/", ["f", "g"]), []);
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
    assert.deepEqual(toPcb(probe, "/", ["b", "a"]), ["f"]);
    assert.deepEqual(toPcb(probe, "/root/child", ["c"]), ["f"]);
    assert.deepEqual(toSchematic(probe, "/", ["f"]), ["a", "b"]);
    assert.deepEqual(toSchematic(probe, "/root/child", ["f"]), ["c"]);
    other.unit = 2;
    const conflicting = createProbeIndex(project, board);
    assert.deepEqual(toSchematic(conflicting, "/", ["f"]), ["a"]);
    assert.deepEqual(toPcb(conflicting, "/root/child", ["c"]), []);
});

test("unresolved instance annotations disable fallback but preserve independent exact links", () => {
    const missing = symbol("shared", "R2");
    missing.instances = { projects: [{ paths: [{ path: "/foreign", reference: "R1" }] }] };
    const symbols = [missing, symbol("r", "R1"), symbol("c", "C1"), { ...symbol("d", "D1"), on_board: false }];
    const probe = index(symbols, [footprint("f", "R1"), footprint("g", "C1", "/c"), footprint("h", "D1", "/d")]);
    assert.deepEqual(toPcb(probe, "/", ["r", "c", "d"]), ["g"]);
});
