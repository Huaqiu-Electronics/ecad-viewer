import { delegate } from "../../../base/events";
import { css, html } from "../../../base/web-components";
import { KCUIElement } from "../../../kc-ui";
import { KicadSch } from "../../../kicad/schematic";
import { SheetLoadEvent } from "../../../viewers/base/events";
import type { SchematicViewer } from "../../../viewers/schematic/viewer";
import type { Project } from "../../project";
import {
    build_schematic_hierarchy,
    type HierarchyNode,
} from "../../schematic_hierarchy";

const INDENT = 14;

/**
 * 原理图的层次树导航，等价于 KiCad 左侧的层次导航面板。
 *
 * 树数据来自 Project.page 的 sheet_path，展开状态和当前页都在元素内部维护，
 * 点击节点会通过 viewer.load() 切换到对应 sheet 实例。
 */
export class SchHierarchyTreeElement extends KCUIElement {
    static override styles = [
        ...KCUIElement.styles,
        css`
            :host {
                display: block;
                width: 100%;
                height: 100%;
                overflow-y: auto;
                overflow-x: hidden;
                background-color: var(--panel-bg);
                color: var(--panel-fg);
                font-size: 1.2em;
                user-select: none;
            }

            .tree {
                padding: 6px 4px 12px 0;
            }

            .row {
                display: flex;
                align-items: center;
                gap: 4px;
                padding: 3px 6px 3px 0;
                border-radius: 4px;
                cursor: pointer;
                white-space: nowrap;
            }

            .row:hover {
                background-color: rgba(255, 255, 255, 0.08);
            }

            .row.active {
                background-color: rgba(58, 117, 173, 0.45);
            }

            .row.missing {
                opacity: 0.45;
                font-style: italic;
                cursor: default;
            }

            .row.missing:hover {
                background-color: transparent;
            }

            .caret {
                flex: 0 0 ${INDENT}px;
                width: ${INDENT}px;
                text-align: center;
                opacity: 0.7;
            }

            .label {
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .page {
                margin-left: auto;
                padding-left: 8px;
                opacity: 0.6;
            }
        `,
    ];

    #project: Project;
    #viewer: SchematicViewer;
    #roots: HierarchyNode[] = [];
    #nodes_by_path = new Map<string, HierarchyNode>();
    #expanded = new Set<string>();
    #active_path?: string;

    override connectedCallback() {
        (async () => {
            this.#project = await this.requestContext("project");
            await this.#project.loaded;
            this.#viewer =
                await this.requestLazyContext<SchematicViewer>("viewer");
            await this.#viewer.loaded;

            this.#roots = build_schematic_hierarchy(this.#project);
            this.#index_nodes(this.#roots);
            // 与 KiCad 默认一致：全部展开
            this.#expand_all(this.#roots);
            this.#active_path = this.#viewer.sheet_path;
            super.connectedCallback();
        })();
    }

    override initialContentCallback() {
        this.addDisposable(
            this.#viewer.addEventListener(SheetLoadEvent.type, () => {
                this.#active_path = this.#viewer.sheet_path;
                if (this.#active_path) this.#expand_to(this.#active_path);
                this.update();
            }),
        );

        this.addDisposable(
            delegate(this.renderRoot, ".row", "click", (event, source) => {
                this.#on_row_click(event, source);
            }),
        );
    }

    override render() {
        const rows: HTMLElement[] = [];
        this.#render_nodes(this.#roots, 0, rows);
        return html`<div class="tree">${rows}</div>` as HTMLElement;
    }

    #render_nodes(nodes: HierarchyNode[], depth: number, out: HTMLElement[]) {
        for (const node of nodes) {
            const has_children = node.children.length > 0;
            const expanded = this.#expanded.has(node.sheet_path);

            const classes = ["row"];
            if (node.missing) classes.push("missing");
            if (node.sheet_path === this.#active_path) classes.push("active");

            out.push(
                html`<div
                    class="${classes.join(" ")}"
                    data-path="${node.sheet_path}"
                    title="${node.sheet_path}"
                    style="padding-left: ${depth * INDENT}px">
                    <span class="caret"
                        >${has_children ? (expanded ? "▾" : "▸") : ""}</span
                    >
                    <span class="label">${node.name}</span>
                    <span class="page">${node.page_number ?? ""}</span>
                </div>` as HTMLElement,
            );

            if (has_children && expanded) {
                this.#render_nodes(node.children, depth + 1, out);
            }
        }
    }

    #on_row_click(event: Event, row: HTMLElement) {
        const sheet_path = row.getAttribute("data-path");
        if (!sheet_path) return;

        const node = this.#nodes_by_path.get(sheet_path);
        if (!node) return;

        const target = event.target;
        if (target instanceof Element && target.closest(".caret")) {
            if (!node.children.length) return;
            if (this.#expanded.has(sheet_path)) {
                this.#expanded.delete(sheet_path);
            } else {
                this.#expanded.add(sheet_path);
            }
            this.update();
            return;
        }

        if (node.missing || !node.page) return;

        const document = node.page.document;
        if (document instanceof KicadSch) {
            this.#viewer.load(document, node.page.sheet_path);
        }
    }

    #index_nodes(nodes: HierarchyNode[]) {
        for (const node of nodes) {
            this.#nodes_by_path.set(node.sheet_path, node);
            this.#index_nodes(node.children);
        }
    }

    #expand_all(nodes: HierarchyNode[]) {
        for (const node of nodes) {
            if (node.children.length) this.#expanded.add(node.sheet_path);
            this.#expand_all(node.children);
        }
    }

    /** 展开当前页的所有祖先节点，保证高亮行可见 */
    #expand_to(sheet_path: string) {
        let parent = sheet_path;
        for (;;) {
            const idx = parent.lastIndexOf("/");
            if (idx <= 0) break;
            parent = parent.slice(0, idx);
            if (!this.#nodes_by_path.has(parent)) continue;
            this.#expanded.add(parent);
        }
    }
}

window.customElements.define(
    "kc-sch-hierarchy-tree",
    SchHierarchyTreeElement,
);
