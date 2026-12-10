import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const require = createRequire(import.meta.url);
require("tsx/cjs");
const { BoardParser } = require("../src/board_parser.ts");

function decodeEscape(_, char) {
    switch (char) {
        case "n": return "\n";
        case "r": return "\r";
        case "t": return "\t";
        case '"': return '"';
        case "\\": return "\\";
        case "a": return "\x07";
        case "b": return "\b";
        case "f": return "\f";
        case "v": return "\v";
        default: return "\\" + char;
    }
}

// Independent S-expression reader for KiCad's serialized reference files.
// Numeric tokens remain distinct from quoted network names.
function readSExpression(source) {
    const tokens = /\s+|"(?:\\[\s\S]|[^"\\])*"|[()]|[^\s()"]+/gy;
    const stack = [[]];
    let match;
    let consumed = 0;
    while ((match = tokens.exec(source)) !== null) {
        consumed = tokens.lastIndex;
        const token = match[0];
        if (/^\s/.test(token)) {
            continue;
        }
        if (token === "(") {
            const child = [];
            stack.at(-1).push(child);
            stack.push(child);
        } else if (token === ")") {
            if (stack.length === 1) {
                throw new Error("Unexpected closing parenthesis");
            }
            stack.pop();
        } else if (token.startsWith('"')) {
            stack.at(-1).push(token.slice(1, -1).replace(/\\([\s\S])/g, decodeEscape));
        } else {
            stack.at(-1).push(/^[+-]?\d+$/.test(token) ? Number(token) : token);
        }
    }
    if (consumed !== source.length || stack.length !== 1 || stack[0].length !== 1) {
        throw new Error("Incomplete board expression");
    }
    return stack[0][0];
}

function children(node, ...kinds) {
    const matches = [];
    for (const entry of node) {
        if (Array.isArray(entry) && kinds.includes(entry[0])) {
            matches.push(entry);
        }
    }
    return matches;
}

function property(node, kind) {
    return children(node, kind)[0]?.[1];
}

function isCopperLayer(layer) {
    return String(layer).endsWith(".Cu");
}

function addRawNetwork(item, kind, declared, records) {
    const reference = property(item, "net");
    let name = "";
    if (typeof reference === "string") {
        name = reference;
    } else if (typeof reference === "number" && reference !== 0) {
        name = declared.get(reference);
        if (name === undefined) {
            throw new Error(`Reference to undeclared network ${reference}`);
        }
    }
    if (kind === "zone") {
        const layers = children(item, "layers")[0]?.slice(1) ?? [property(item, "layer")].filter(Boolean);
        if (children(item, "keepout").length || (layers.length && !layers.some(isCopperLayer))) {
            name = "";
        } else if (typeof reference !== "string" && property(item, "net_name")) {
            name = String(property(item, "net_name"));
        }
    }
    if (kind === "graphic" && !String(property(item, "layer")).endsWith(".Cu")) {
        name = "";
    }
    if (kind === "graphic" && name === "") {
        return;
    }
    const id = property(item, "uuid") ?? property(item, "tstamp");
    records.push({ kind, id: id === undefined ? null : String(id), name });
}

function addRawGraphics(parent, prefix, declared, records) {
    const tags = [];
    for (const kind of ["line", "circle", "arc", "poly", "rect"]) {
        tags.push(prefix + kind);
    }
    for (const item of children(parent, ...tags)) {
        if (children(item, "net").length) {
            addRawNetwork(item, "graphic", declared, records);
        }
    }
}

function rawNetworks(root) {
    const declared = new Map();
    for (const net of children(root, "net")) {
        declared.set(net[1], String(net[2]));
    }
    const records = [];
    for (const item of children(root, "footprint", "module")) {
        for (const pad of children(item, "pad")) {
            addRawNetwork(pad, "pad", declared, records);
        }
        for (const zone of children(item, "zone")) {
            addRawNetwork(zone, "zone", declared, records);
        }
        addRawGraphics(item, "fp_", declared, records);
    }
    for (const item of children(root, "segment", "arc", "via", "zone")) {
        addRawNetwork(item, item[0], declared, records);
    }
    addRawGraphics(root, "gr_", declared, records);
    return records;
}

function addParsedNetwork(item, kind, reference, names, records) {
    const code = typeof reference === "object" ? reference?.number : reference;
    const name = code === undefined || code === 0 ? "" : code === -1 ? null : names.get(code);
    if (name === undefined) {
        throw new Error(`Unresolved parsed net code ${code}`);
    }
    if (typeof reference === "object" && reference?.name !== (name ?? "")) {
        throw new Error(`Inconsistent pad net ${code}`);
    }
    if (kind === "zone" && (item.net_name ?? "") !== (name ?? "")) {
        throw new Error(`Inconsistent zone net ${code}`);
    }
    if (kind === "graphic" && name === "") {
        return;
    }
    records.push({ kind, id: item.uuid ?? item.tstamp ?? null, name });
}

function parsedNetworks(board) {
    const names = new Map();
    for (const net of board.nets ?? []) {
        names.set(net.number, net.name);
    }
    const records = [];
    for (const footprint of board.footprints ?? []) {
        for (const pad of footprint.pads ?? []) {
            addParsedNetwork(pad, "pad", pad.net, names, records);
        }
        for (const zone of footprint.zones ?? []) {
            addParsedNetwork(zone, "zone", zone.net, names, records);
        }
        for (const graphic of footprint.drawings ?? []) {
            if (graphic.net !== undefined) {
                addParsedNetwork(graphic, "graphic", graphic.net, names, records);
            }
        }
    }
    for (const item of board.segments ?? []) {
        addParsedNetwork(item, "mid" in item ? "arc" : "segment", item.net, names, records);
    }
    for (const via of board.vias ?? []) {
        addParsedNetwork(via, "via", via.net, names, records);
    }
    for (const zone of board.zones ?? []) {
        addParsedNetwork(zone, "zone", zone.net, names, records);
    }
    for (const graphic of board.drawings ?? []) {
        if (graphic.net !== undefined) {
            addParsedNetwork(graphic, "graphic", graphic.net, names, records);
        }
    }
    return records;
}

// Old boards can contain duplicate timestamps/UUIDs. Never match those
// as unique identities: the same-file ordered comparison checks them too.
function uniqueIndex(records) {
    const index = new Map();
    const duplicates = new Set();
    for (const record of records) {
        if (record.id === null) {
            continue;
        }
        const key = record.kind + ":" + record.id;
        if (index.has(key)) {
            duplicates.add(key);
        } else {
            index.set(key, record.name);
        }
    }
    for (const key of duplicates) {
        index.delete(key);
    }
    return { index, duplicates };
}

function compare(expected, actual) {
    const counts = new Map();
    for (const record of expected) {
        const key = JSON.stringify([record.kind, record.name]);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const record of actual) {
        const key = JSON.stringify([record.kind, record.name]);
        counts.set(key, (counts.get(key) ?? 0) - 1);
    }
    const differences = [];
    for (const entry of counts) {
        if (entry[1] !== 0) {
            differences.push(entry);
        }
    }
    const left = uniqueIndex(expected);
    const right = uniqueIndex(actual);
    let matched = 0;
    const mismatches = [];
    for (const [key, name] of right.index) {
        if (left.index.has(key)) {
            matched++;
            if (left.index.get(key) !== name) {
                mismatches.push({ key, expected: left.index.get(key), actual: name });
            }
        }
    }
    return {
        expected: expected.length,
        actual: actual.length,
        matched,
        duplicateIdKeys: new Set([...left.duplicates, ...right.duplicates]).size,
        mismatchCount: mismatches.length,
        mismatches: mismatches.slice(0, 10),
        differenceCount: differences.length,
        differences: differences.slice(0, 10),
        pass: differences.length === 0 && mismatches.length === 0,
    };
}

function recordsOfKind(records, kind) {
    const matching = [];
    for (const record of records) {
        if (record.kind === kind) {
            matching.push(record);
        }
    }
    return matching;
}

// For the same serialized board, collection order is stable within each kind.
// This also verifies objects without UUIDs instead of only comparing net counts.
function compareInOrder(expected, actual) {
    const kinds = new Set();
    for (const record of expected) {
        kinds.add(record.kind);
    }
    for (const record of actual) {
        kinds.add(record.kind);
    }
    let checked = 0;
    let mismatches = 0;
    for (const kind of kinds) {
        const left = recordsOfKind(expected, kind);
        const right = recordsOfKind(actual, kind);
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
            checked++;
            if (left[i]?.name !== right[i]?.name || left[i]?.id !== right[i]?.id) {
                mismatches++;
            }
        }
    }
    return { checked, mismatches, pass: mismatches === 0 };
}

const corpus = process.argv[2];
if (!corpus) {
    throw new Error("Usage: node validate-net-corpus.mjs <corpus-directory>");
}
const manifest = JSON.parse(fs.readFileSync(path.join(corpus, "manifest.json"), "utf8"));
const results = [];
for (const entry of manifest.results) {
    const result = { id: entry.id, source: entry.source, version: entry.version, upgradedVersion: entry.upgradedVersion };
    let reference;
    let original;
    let upgraded;
    try {
        if (entry.upgrade !== true) {
            throw new Error("KiCad reference upgrade did not succeed");
        }
        const source = fs.readFileSync(path.join(corpus, entry.id, "upgraded.kicad_pcb"), "utf8");
        const start = performance.now();
        upgraded = parsedNetworks(new BoardParser().parse(source));
        result.upgradedParseMs = Math.round(performance.now() - start);
        reference = rawNetworks(readSExpression(source));
        result.upgraded = compare(reference, upgraded);
        result.upgradedOrder = compareInOrder(reference, upgraded);
        result.upgradedGraphics = reference.filter((item) => item.kind === "graphic").length;
    } catch (error) {
        result.upgradedError = String(error);
    }
    try {
        const source = fs.readFileSync(path.join(corpus, entry.id, "original.kicad_pcb"), "utf8");
        const start = performance.now();
        original = parsedNetworks(new BoardParser().parse(source));
        result.originalParseMs = Math.round(performance.now() - start);
        result.originalOrphans = original.filter((item) => item.name === null).length;
        if (reference) {
            result.original = compare(reference, original);
        }
    } catch (error) {
        result.originalError = String(error);
    }
    results.push(result);
    if (results.length % 10 === 0) {
        console.log("Validated", results.length);
    }
}
const summary = {
    boards: results.length,
    downloaded: manifest.results.filter((r) => r.download === true).length,
    officialUpgrades: manifest.results.filter((r) => r.upgrade === true).length,
    upgradedGraphics: results.reduce((sum, r) => sum + (r.upgradedGraphics ?? 0), 0),
    originalOrphans: results.reduce((sum, r) => sum + (r.originalOrphans ?? 0), 0),
    originalParsed: results.filter((r) => !r.originalError).length,
    upgradedParsed: results.filter((r) => !r.upgradedError).length,
    originalPass: results.filter((r) => r.original?.pass).length,
    upgradedPass: results.filter((r) => r.upgraded?.pass && r.upgradedOrder?.pass).length,
    upgradedOrderedObjects: results.reduce((sum, r) => sum + (r.upgradedOrder?.checked ?? 0), 0),
    upgradedOrderedMismatches: results.reduce((sum, r) => sum + (r.upgradedOrder?.mismatches ?? 0), 0),
    upgradedObjects: results.reduce((sum, r) => sum + (r.upgraded?.expected ?? 0), 0),
    upgradedMatchedIds: results.reduce((sum, r) => sum + (r.upgraded?.matched ?? 0), 0),
    originalMatchedIds: results.reduce((sum, r) => sum + (r.original?.matched ?? 0), 0),
    upgradedIdMismatches: results.reduce((sum, r) => sum + (r.upgraded?.mismatchCount ?? 0), 0),
    originalIdMismatches: results.reduce((sum, r) => sum + (r.original?.mismatchCount ?? 0), 0),
};
fs.writeFileSync(path.join(corpus, "validation-results.json"), JSON.stringify({ summary, results }, null, 2));
console.log(JSON.stringify(summary));
for (const result of results.filter((r) => !r.original?.pass || !r.upgraded?.pass || !r.upgradedOrder?.pass)) {
    console.log(JSON.stringify(result));
}
if (summary.originalPass !== summary.boards || summary.upgradedPass !== summary.boards) {
    process.exitCode = 1;
}
