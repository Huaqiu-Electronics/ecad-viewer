import type { boardProto, schematicProto } from "@huaqiu/kicad-sexpr-parser";

/** Each use of a shared schematic file has its own path and annotations. */
export interface CrossProbeSheet {
    readonly sheetPath: string;
    readonly document: schematicProto.I_KicadSch;
}

export interface CrossProbeProject {
    readonly rootUuid: string;
    readonly sheets: readonly CrossProbeSheet[];
    /** Incomplete hierarchies cannot establish project-wide reference uniqueness. */
    readonly complete: boolean;
}

interface SymbolInstance {
    sheet: string;
    id: string;
    path?: string;
    reference: string;
    library: string;
    unit: number;
    units?: Set<number>;
}

function group<T>(items: readonly T[], key: (item: T) => string | undefined) {
    const result = new Map<string, T[]>();
    for (const item of items) {
        const value = key(item);
        if (!value) {
            continue;
        }
        const entries = result.get(value);
        if (entries) {
            entries.push(item);
        } else {
            result.set(value, [item]);
        }
    }
    return result;
}

// KiCad may omit the root UUID on the PCB. Never discard arbitrary ancestors.
function normalize(path: string, root: string) {
    if (path === "/") {
        return "";
    }
    if (!path?.startsWith("/") || path.includes("//")) {
        return undefined;
    }
    const parts = path.slice(1).replace(/\/$/, "").split("/");
    if (root && parts[0] === root) {
        parts.shift();
    }
    return parts.length ? "/" + parts.join("/") : "";
}

function libraryUnits(library: schematicProto.I_LibSymbol) {
    const units = new Set<number>();
    for (const child of library.children ?? []) {
        // Child names end in _<unit>_<body style>. Unit zero is shared.
        const unit = Number(/_(\d+)_\d+$/.exec(child.name)?.[1]);
        if (unit > 0) {
            units.add(unit);
        }
    }
    return units;
}

function readSymbols(project: CrossProbeProject) {
    const result: SymbolInstance[] = [];
    let complete = project.complete;
    const documents = new Set(project.sheets.map((sheet) => sheet.document));
    const legacy = group(
        [...documents].flatMap((doc) => doc.symbol_instances ?? []),
        (row) => normalize(row.path, project.rootUuid),
    );

    for (const { sheetPath, document } of project.sheets) {
        const sheet = normalize(sheetPath, project.rootUuid);
        if (sheet === undefined) {
            complete = false;
            continue;
        }
        const libraries = new Map((document.lib_symbols ?? []).map((lib) => [lib.name, libraryUnits(lib)]));
        for (const [index, symbol] of (document.symbols ?? []).entries()) {
            if (symbol.on_board === false) {
                continue;
            }
            const path = symbol.uuid ? sheet + "/" + symbol.uuid : undefined;
            const rows = (symbol.instances?.projects ?? []).flatMap((entry) => entry.paths ?? []);
            const matching = rows.filter((row) => {
                const key = normalize(row.path, project.rootUuid);
                return key !== undefined && (key === sheet || key === path);
            });
            const candidates = matching.length || !path ? matching : legacy.get(path) ?? [];
            if (candidates.length > 1 || (rows.length && !candidates.length)) {
                // An unresolved annotation could duplicate any other reference.
                complete = false;
                continue;
            }
            const instance = candidates[0];
            const reference = instance?.reference || symbol.properties?.find((p) => p.name === "Reference")?.text;
            const library = symbol.lib_name || symbol.lib_id;
            result.push({
                sheet,
                path,
                id: symbol.uuid || "@index:" + index,
                reference: reference?.trim() ?? "",
                unit: instance?.unit ?? symbol.unit,
                library,
                units: libraries.get(library),
            });
        }
    }
    return { symbols: result, complete };
}

function sameComponent(symbols: SymbolInstance[]) {
    const first = symbols[0];
    if (!first?.library || !first.units || first.units.size < 2) {
        return false;
    }
    const seen = new Set<number>();
    for (const symbol of symbols) {
        if (symbol.library !== first.library || !first.units.has(symbol.unit) ||
            !symbol.units?.has(symbol.unit) || symbol.units.size < 2 || seen.has(symbol.unit)) {
            return false;
        }
        seen.add(symbol.unit);
    }
    return true;
}

function footprintReference(fp: boardProto.I_Footprint) {
    const reference = fp.properties?.Reference ||
        fp.properties_kicad_8?.find((p) => p.name === "Reference")?.value ||
        fp.fp_texts?.find((text) => text.type === "reference")?.text;
    return reference?.trim() ?? "";
}

interface ProbePage {
    readonly toPcb: ReadonlyMap<string, string>;
    readonly toSchematic: ReadonlyMap<string, readonly string[]>;
}

export interface ProbeIndex {
    readonly rootUuid: string;
    readonly sheetPaths: readonly string[];
    readonly pages: ReadonlyMap<string, ProbePage>;
}

/** Build both directions from the same verified pairs, scoped to this review. */
export function createProbeIndex(project: CrossProbeProject, board: boardProto.I_KicadPCB): ProbeIndex {
    const { symbols, complete } = readSymbols(project);
    const byPath = group(symbols, (symbol) => symbol.path);
    const byReference = group(symbols, (symbol) => symbol.reference);
    const footprints = board.footprints ?? [];
    const byId = group(footprints, (fp) => fp.uuid || fp.tstamp);
    const byLink = group(footprints, (fp) => normalize(fp.path, project.rootUuid));
    const pages = new Map<string, { toPcb: Map<string, string>; toSchematic: Map<string, string[]> }>();

    for (const [reference, matches] of group(footprints, footprintReference)) {
        const fp = matches[0];
        if (matches.length !== 1 || !fp || fp.attr?.board_only || /\?|^#|^\$\{/.test(reference)) {
            continue;
        }
        const id = fp.uuid || fp.tstamp;
        const candidates = byReference.get(reference);
        if (!id || byId.get(id)?.length !== 1 || !candidates) {
            continue;
        }
        let targets = candidates;
        if (fp.path) {
            const path = normalize(fp.path, project.rootUuid);
            const exact = path && byPath.get(path);
            if (!path || !exact || exact.length !== 1 || byLink.get(path)?.length !== 1 ||
                exact[0]?.reference !== reference) {
                continue;
            }
            // Even when grouping cannot be proven, keep an independently verified link.
            if (candidates.length > 1 && (!complete || !sameComponent(candidates))) {
                targets = exact;
            }
        } else if (!complete || (candidates.length > 1 && !sameComponent(candidates))) {
            continue;
        }

        for (const target of targets) {
            if (target.path && (byPath.get(target.path)?.length !== 1 ||
                byLink.get(target.path)?.some((other) => other !== fp))) {
                continue;
            }
            let page = pages.get(target.sheet);
            if (!page) {
                page = { toPcb: new Map(), toSchematic: new Map() };
                pages.set(target.sheet, page);
            }
            page.toPcb.set(target.id, id);
            const ids = page.toSchematic.get(id) ?? [];
            ids.push(target.id);
            page.toSchematic.set(id, ids);
        }
    }

    return { rootUuid: project.rootUuid, sheetPaths: project.sheets.map(sheet => sheet.sheetPath), pages };
}

function pageFor(index: ProbeIndex, sheetPath: string) {
    const key = normalize(sheetPath, index.rootUuid);
    return key === undefined ? undefined : index.pages.get(key);
}

export function footprintCounts(index: ProbeIndex, ids: readonly string[]): ReadonlyMap<string, number> {
    const selected = new Set(ids);
    const counts = new Map<string, number>();
    for (const sheetPath of index.sheetPaths) {
        const footprints = pageFor(index, sheetPath)?.toSchematic;
        if (!footprints) {
            continue;
        }
        // A multi-unit symbol may have several highlights for one footprint.
        let count = 0;
        for (const id of footprints.keys()) {
            if (selected.has(id)) {
                count++;
            }
        }
        if (count > 0) {
            counts.set(sheetPath, count);
        }
    }
    return counts;
}

export function toPcb(index: ProbeIndex, sheetPath: string, ids: readonly string[]): string[] {
    const page = pageFor(index, sheetPath);
    return [...new Set(ids.flatMap(id => page?.toPcb.get(id) ?? []))];
}

export function toSchematic(index: ProbeIndex, sheetPath: string, ids: readonly string[]): string[] {
    const page = pageFor(index, sheetPath);
    return [...new Set(ids)].flatMap(id => page?.toSchematic.get(id) ?? []);
}
