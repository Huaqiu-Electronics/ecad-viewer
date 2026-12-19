/**
 * 让原理图按「当前 sheet 实例」显示位号。
 *
 * 背景：一个 .kicad_sch 文件可以被多个 sheet 符号复用（bom_1 里
 * `RK860-2_DCDC Module .kicad_sch` 就同时挂在 -20 和 -30 两个实例下），
 * 每个实例的位号写在该符号的 `instances` 里：
 *
 *   instances.projects[].paths[] = { path: "/<rootUuid>/<sheetUuid>", reference: "C308" }
 *
 * 而 0.2.6 的渲染器里 `SchematicSymbol.reference` 只读文件里那份
 * `properties["Reference"].text`（也就是第一个实例的位号），`load()` 也不接
 * sheet_path —— 所以 -30 的子图会显示成 -20 的位号。
 *
 * 这里的做法是：渲染前按 sheetPath 找到对应实例的位号，浅拷贝一份文档把
 * Reference 文本替换掉。只改真正需要改的符号，其余对象保持原引用，
 * 原始 proto 不被修改（同一个文件可能同时被两个 pane 用着）。
 */

interface PropertyPod {
    name?: string;
    text?: string;
}

interface PathPod {
    path?: string;
    reference?: string;
}

interface ProjectPod {
    paths?: readonly PathPod[];
}

interface InstancesPod {
    projects?: readonly ProjectPod[];
}

interface SymbolPod {
    properties?: readonly PropertyPod[];
    instances?: InstancesPod;
}

interface DocumentPod {
    symbols?: readonly SymbolPod[];
}

/** 在符号的实例表里找出属于某个 sheetPath 的位号 */
function referenceForPath(
    symbol: SymbolPod,
    sheetPath: string,
): string | undefined {
    for (const project of symbol.instances?.projects ?? []) {
        for (const entry of project.paths ?? []) {
            if (
                entry.path === sheetPath &&
                typeof entry.reference === "string" &&
                entry.reference !== ""
            ) {
                return entry.reference;
            }
        }
    }
    return undefined;
}

/**
 * 返回一份「位号已按 sheetPath 修正」的文档；不需要修改时原样返回同一个对象。
 */
export function withSheetInstanceRefs<T>(document: T, sheetPath?: string): T {
    if (
        sheetPath === undefined ||
        document === null ||
        typeof document !== "object"
    )
        return document;

    const doc = document as DocumentPod;
    if (!Array.isArray(doc.symbols)) return document;

    let changed = false;
    const symbols = doc.symbols.map((symbol) => {
        const reference = referenceForPath(symbol, sheetPath);
        if (reference === undefined) return symbol;

        const properties = symbol.properties;
        if (properties === undefined) return symbol;
        const index = properties.findIndex(
            (property: PropertyPod) => property.name === "Reference",
        );
        if (index < 0) return symbol;
        if (properties[index]?.text === reference) return symbol;

        changed = true;
        const nextProperties = properties.slice();
        nextProperties[index] = { ...properties[index], text: reference };
        return { ...symbol, properties: nextProperties };
    });

    return changed ? ({ ...doc, symbols } as unknown as T) : document;
}
