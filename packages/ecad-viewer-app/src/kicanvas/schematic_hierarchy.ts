import { sorted_by_numeric_strings } from "../base/array";
import { KicadSch } from "../kicad/schematic";
import type { Project, ProjectPage } from "./project";

/**
 * 原理图层次树节点。
 *
 * 层次关系来自 ProjectPage.sheet_path（KiCad 的实例路径，形如
 * `/rootUuid/sheetUuid/...`）：父节点的 sheet_path 就是去掉最后一段。
 * 这样同一个 .kicad_sch 被多处引用时也能区分成不同的节点。
 */
export interface HierarchyNode {
    sheet_path: string;
    name: string;
    /** 该页对应的 .kicad_sch 文件名；占位节点为期望但缺失的文件名 */
    filename?: string;
    page_number?: string;
    page?: ProjectPage;
    /** true 表示层次里引用了该 sheet，但对应文件不存在 */
    missing: boolean;
    children: HierarchyNode[];
}

function schematic_document(page?: ProjectPage): KicadSch | undefined {
    const document = page?.document;
    return document instanceof KicadSch ? document : undefined;
}

/**
 * 按页码排序（与 KiCad 层次导航一致）。没有页码的节点（缺失文件的占位
 * 节点）排在最后，保持原有相对顺序。
 */
function sort_by_page(nodes: HierarchyNode[]) {
    const with_page = sorted_by_numeric_strings(
        nodes.filter((n) => n.page_number),
        (n) => n.page_number!,
    );
    const without_page = nodes.filter((n) => !n.page_number);

    nodes.length = 0;
    nodes.push(...with_page, ...without_page);

    for (const node of nodes) sort_by_page(node.children);
}

/**
 * 从项目根原理图出发还原层次树。
 *
 * 只沿根页面的 sheet 符号向下展开，工程里没有被根层次引用的 .kicad_sch
 *（其他工程的副本、独立子工程等）不会出现在树上，这与 KiCad 的层次导航
 * 行为一致。层次里引用了但文件缺失的 sheet 会补一个占位节点。
 */
export function build_schematic_hierarchy(
    project: Project,
): HierarchyNode[] {
    const root_page = project.root_schematic_page;
    if (!root_page) return [];

    // 同一个 sheet_path 可能出现多个页面（例如 zip 里带了同一份设计的副本），
    // 优先选用文件名与父图纸 sheetfile 一致的那个。
    const pages_by_path = new Map<string, ProjectPage[]>();
    for (const page of project.pages) {
        const pages = pages_by_path.get(page.sheet_path);
        if (pages) {
            pages.push(page);
        } else {
            pages_by_path.set(page.sheet_path, [page]);
        }
    }

    const used = new Set<string>();

    const node_for = (page: ProjectPage, name?: string): HierarchyNode => ({
        sheet_path: page.sheet_path,
        name: name ?? (page.name || page.filename),
        filename: page.filename,
        page_number: page.page,
        page,
        missing: false,
        children: [],
    });

    const walk = (node: HierarchyNode) => {
        const page = node.page;
        const document = schematic_document(page);
        if (!page || !document) return;

        for (const sheet of document.sheets) {
            const sheet_path = `${page.sheet_path}/${sheet.uuid}`;
            const candidates = pages_by_path.get(sheet_path) ?? [];

            const child_page =
                candidates.find(
                    (p) =>
                        p.filename === sheet.sheetfile &&
                        !used.has(p.project_path),
                ) ?? candidates.find((p) => !used.has(p.project_path));

            if (!child_page) {
                node.children.push({
                    sheet_path,
                    name: sheet.sheetname ?? sheet.sheetfile ?? sheet_path,
                    filename: sheet.sheetfile,
                    page: undefined,
                    missing: true,
                    children: [],
                });
                continue;
            }

            used.add(child_page.project_path);
            const child = node_for(child_page);
            node.children.push(child);
            walk(child);
        }
    };

    const root = node_for(root_page, "Root");
    used.add(root_page.project_path);
    walk(root);

    sort_by_page(root.children);
    return [root];
}
