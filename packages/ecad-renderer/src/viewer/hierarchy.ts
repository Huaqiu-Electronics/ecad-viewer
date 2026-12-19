import type { schematicProto } from "@huaqiu/kicad-sexpr-parser";

export interface HierarchyNode {
    /** KiCad 的 sheet_path，形如 `/{rootUuid}/{sheetUuid}`；层次内唯一 */
    sheetPath: string;
    /** 显示名：优先 sheetname 属性，退回文件名 */
    name: string;
    /** 该页对应的 .kicad_sch 文件名（sheetfile 属性原文） */
    filename?: string;
    pageNumber?: string;
    /** 该页对应的已解析文档；undefined 表示层次里引用了但文件没读到 */
    document?: schematicProto.I_KicadSch;
    /** 层次里引用了该 sheet，但对应文件不在已加载的集合里 */
    missing: boolean;
    children: HierarchyNode[];
}

// Navigation falls back to the first matching sheet in hierarchy order.
export function* walkSheets(
    nodes: readonly HierarchyNode[],
): Generator<HierarchyNode> {
    for (const node of nodes) {
        yield node;
        if (node.document && !node.missing) {
            yield* walkSheets(node.children);
        }
    }
}

/**
 * 层次树里所有「可以打开」的页：有文档、不是缺失节点。
 *
 * 供后面的面板做「切换到某页」时的合法性判断，也便于宿主在没有选中页时
 * 挑一个默认页——根页未必是用户想看的那个。
 */
export function selectableNodes(
    nodes: readonly HierarchyNode[],
): HierarchyNode[] {
    return Array.from(walkSheets(nodes)).filter(
        (node) => !node.missing && node.document !== undefined,
    );
}
