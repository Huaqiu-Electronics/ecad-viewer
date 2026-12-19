/**
 * 渲染原理图前的 proto 预处理。
 *
 * 目前两件事：
 *
 * 1. **按 sheet 实例改位号**（见 `sheet-instances.ts`）；
 * 2. **让标了 `hide` 的符号属性真的不画。**
 *
 * 第 2 件是对 0.2.6 的补偿：proto 里隐藏属性是写在属性节点上的
 * （`properties[i].hide === true`，KiCad 8 的 `(hide yes)`），而渲染器的
 * `PropertyPainter.paint()` 只判断 `p.effects.hide`，导致 KiCad 里看不见的
 * Footprint / Datasheet / Description（以及被关掉的 Reference、Value）
 * 全都被画到画布上。这里在渲染前把 `hide` 同步进 `effects`。
 *
 * 只做浅拷贝，原始 proto 不动（同一份文档可能同时被多个 pane 用着）。
 */

import { withSheetInstanceRefs } from "./sheet-instances";

interface PropertyPod {
    hide?: boolean;
    effects?: { hide?: boolean; [key: string]: unknown };
}

interface PropertyHolder {
    properties?: readonly PropertyPod[];
}

interface SchematicPod {
    symbols?: readonly PropertyHolder[];
    sheets?: readonly PropertyHolder[];
    lib_symbols?: readonly PropertyHolder[];
}

/** 把一个节点的隐藏属性标记同步进 effects；无变化时返回原数组 */
function hideMarkedProperties(
    properties: readonly PropertyPod[],
): readonly PropertyPod[] | undefined {
    let changed = false;
    const next = properties.map((property) => {
        if (property.hide !== true) return property;
        if (property.effects?.hide === true) return property;
        changed = true;
        return { ...property, effects: { ...property.effects, hide: true } };
    });
    return changed ? next : undefined;
}

function patchHolders<T extends PropertyHolder>(
    holders: readonly T[],
): readonly T[] | undefined {
    let changed = false;
    const next = holders.map((holder) => {
        const properties = holder.properties;
        if (properties === undefined) return holder;
        const patched = hideMarkedProperties(properties);
        if (patched === undefined) return holder;
        changed = true;
        return { ...holder, properties: patched };
    });
    return changed ? next : undefined;
}

/** 渲染原理图前的统一入口 */
export function prepareSchematic<T>(document: T, sheetPath?: string): T {
    const withRefs = withSheetInstanceRefs(document, sheetPath);
    if (withRefs === null || typeof withRefs !== "object") return withRefs;

    const doc = withRefs as SchematicPod;
    const symbols =
        doc.symbols === undefined ? undefined : patchHolders(doc.symbols);
    const sheets =
        doc.sheets === undefined ? undefined : patchHolders(doc.sheets);
    const libSymbols =
        doc.lib_symbols === undefined
            ? undefined
            : patchHolders(doc.lib_symbols);

    if (
        symbols === undefined &&
        sheets === undefined &&
        libSymbols === undefined
    )
        return withRefs;

    return {
        ...doc,
        ...(symbols === undefined ? {} : { symbols }),
        ...(sheets === undefined ? {} : { sheets }),
        ...(libSymbols === undefined ? {} : { lib_symbols: libSymbols }),
    } as T;
}
