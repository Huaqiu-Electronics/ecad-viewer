import { css, html } from "../../../base/web-components";
import { KCUIElement } from "../../../kc-ui";
import { SchHierarchyTreeElement } from "./sch-hierarchy-tree";
import { SchPreviewListElement } from "./sch-preview-list";

/**
 * 原理图左侧导航面板：在「缩略图列表」和「层次树」之间切换。
 *
 * 之前左侧面板直接就是 SchPreviewListElement，这里把它和新加的层次树
 * 放进同一个面板，用顶部 tab 切换，宽度和位置保持与原来一致。
 */
export class SchSheetNavElement extends KCUIElement {
    static override styles = [
        ...KCUIElement.styles,
        css`
            :host {
                position: absolute;
                left: 0;
                top: 0;
                height: 100%;
                width: calc(max(15%, 240px));
                display: flex;
                flex-direction: column;
                background-color: var(--panel-bg);
            }

            .tabs {
                flex: 0 0 auto;
                display: flex;
                align-items: stretch;
                background-color: var(--panel-bg);
                color: var(--panel-title-fg);
                border-bottom: 1px solid var(--panel-line);
            }

            .tab {
                padding: 8px 10px;
                font-size: 1.1em;
                cursor: pointer;
                opacity: 0.7;
            }

            .tab:hover {
                opacity: 1;
            }

            .tab.active {
                opacity: 1;
                border-bottom: 1px solid var(--tab-border-selected);
            }

            .content {
                position: relative;
                flex: 1 1 auto;
                min-height: 0;
            }
        `,
    ];

    #preview = new SchPreviewListElement();
    #tree = new SchHierarchyTreeElement();
    #tabs: HTMLElement[] = [];
    #panels: HTMLElement[] = [ this.#tree,this.#preview];

    override render() {
        this.#tabs = [ "Hierarchy","Preview"].map((title, index) => {
            const tab = document.createElement("div");
            tab.className = "tab";
            tab.textContent = title;
            tab.addEventListener("click", () => this.#show(index));
            return tab;
        });

        this.#show(0);

        return html`
            <div class="tabs">${this.#tabs}</div>
            <div class="content">${this.#panels}</div>
        `;
    }

    #show(index: number) {
        this.#tabs.forEach((tab, i) => {
            tab.classList.toggle("active", i === index);
        });
        this.#panels.forEach((panel, i) => {
            panel.hidden = i !== index;
        });
    }
}

window.customElements.define("kc-sch-sheet-nav", SchSheetNavElement);
