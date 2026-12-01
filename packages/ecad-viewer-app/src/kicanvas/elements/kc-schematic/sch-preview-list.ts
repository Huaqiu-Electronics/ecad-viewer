/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { css, html } from "../../../base/web-components";
import { KCUIElement } from "../../../kc-ui";
import { KicadSch } from "../../../kicad/schematic";
import type { SchematicViewer } from "../../../viewers/schematic/viewer";
import type { Project } from "../../project";
import {
    build_schematic_hierarchy,
    type HierarchyNode,
} from "../../schematic_hierarchy";
import { SchPreviewElement } from "./sch-preview";

/**
 * 把层次树按先序压平成列表。Preview 只展示根图纸及其层次里实际用到的
 * 图纸，未被引用的 .kicad_sch（同一工程的旧版本、其它工程副本等）不列出，
 * 与 Hierarchy 视图保持一致。
 */
function flatten_hierarchy(nodes: HierarchyNode[]): HierarchyNode[] {
    const result: HierarchyNode[] = [];
    const collect = (list: HierarchyNode[]) => {
        for (const node of list) {
            result.push(node);
            collect(node.children);
        }
    };
    collect(nodes);
    return result;
}

export class SchPreviewListElement extends KCUIElement {
    static override styles = [
        ...KCUIElement.styles,
        css`
            :host {
                position: absolute;
                padding-top: 5px;
                left: 0;
                height: 100%;
                width: calc(max(15%, 240px));
                top: 0;
                bottom: 0;
                flex: 1;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: flex-start;
                background-color: var(--panel-bg);
            }

            ::-webkit-scrollbar {
                position: absolute;
                width: 6px;
                height: 6px;
                margin-left: -6px;
                background: var(--scrollbar-bg);
            }

            ::-webkit-scrollbar-thumb {
                position: absolute;
                background: var(--scrollbar-fg);
            }

            ::-webkit-scrollbar-thumb:hover {
                background: var(--scrollbar-hover-fg);
            }

            ::-webkit-scrollbar-thumb:active {
                background: var(--scrollbar-active-fg);
            }
            .vertical-layout {
                display: content;
                flex-direction: column;
                flex: 1;
                height: 100%;
                width: 100%;
                justify-content: flex-start;
            }
        `,
    ];

    #project: Project;
    #viewers: SchPreviewElement[] = [];
    #sch_viewer: SchematicViewer;

    override connectedCallback() {
        (async () => {
            this.#project = await this.requestContext("project");
            await this.#project.loaded;
            this.#sch_viewer =
                await this.requestLazyContext<SchematicViewer>("viewer");
            await this.#sch_viewer.loaded;
            super.connectedCallback();
        })();
    }

    override initialContentCallback() {
        super.initialContentCallback();
    }
    override render() {
        const vertical_layout = html`<div
            class="vertical-layout"></div>` as HTMLElement;

        for (const node of flatten_hierarchy(
            build_schematic_hierarchy(this.#project),
        )) {
            const sch = node.page?.document;
            if (!(sch instanceof KicadSch)) continue;

            const label = node.name || sch.filename;

            const viewer = new SchPreviewElement(sch, label, node.sheet_path);
            this.#viewers.push(viewer);
            viewer.addEventListener("click", () => {
                this.#sch_viewer.load(sch, node.sheet_path);
            });

            vertical_layout.appendChild(viewer);
        }
        return html` <kc-ui-panel>
            <kc-ui-panel-body> ${vertical_layout} </kc-ui-panel-body>
        </kc-ui-panel>`;
    }
}

window.customElements.define("sch-preview-list-panel", SchPreviewListElement);
