/**
 * Reusable schematic hierarchy display.
 * The consumer supplies resolved nodes and handles navigation.
 */

import { useCallback, useEffect, useState } from "react";
import { t } from "./i18n";
import { useLocale } from "./use-locale";

import type { HierarchyNode } from "./hierarchy";

export interface HierarchyTreeProps {
    nodes: readonly HierarchyNode[];
    activePath?: string;
    onSelect: (node: HierarchyNode) => void;
}

const INDENT = 14;

/** 有子节点的路径，用于初始化「全展开」 */
function collectExpandable(nodes: readonly HierarchyNode[]): string[] {
    const paths: string[] = [];
    const walk = (list: readonly HierarchyNode[]): void => {
        for (const node of list) {
            if (node.children.length > 0) paths.push(node.sheetPath);
            walk(node.children);
        }
    };
    walk(nodes);
    return paths;
}

/** `/{a}/{b}/{c}` → [`/{a}/{b}`, `/{a}`]，由近及远 */
function ancestorPaths(sheetPath: string): string[] {
    const ancestors: string[] = [];
    let current = sheetPath;
    for (;;) {
        const index = current.lastIndexOf("/");
        if (index <= 0) break;
        current = current.slice(0, index);
        ancestors.push(current);
    }
    return ancestors;
}

export function HierarchyTree({
    nodes,
    activePath,
    onSelect,
}: HierarchyTreeProps) {
    useLocale();
    const [expanded, setExpanded] = useState<Set<string>>(
        () => new Set(collectExpandable(nodes)),
    );

    // 工程重建（nodes 换了一份）时把新出现的分支并进展开集合，
    // 但不覆盖用户已经折叠过的选择
    useEffect(() => {
        setExpanded((previous) => {
            const next = new Set(previous);
            for (const path of collectExpandable(nodes)) next.add(path);
            return next;
        });
    }, [nodes]);

    // 跳到某个深层页时（树里点、或者外部按文件打开）展开它的所有祖先
    useEffect(() => {
        if (activePath === undefined) return;
        setExpanded((previous) => {
            const next = new Set(previous);
            for (const path of ancestorPaths(activePath)) next.add(path);
            return next;
        });
    }, [activePath]);

    const toggleExpanded = useCallback((sheetPath: string) => {
        setExpanded((previous) => {
            const next = new Set(previous);
            if (next.has(sheetPath)) next.delete(sheetPath);
            else next.add(sheetPath);
            return next;
        });
    }, []);

    if (nodes.length === 0) {
        return (
            <div className="tree-empty">{t("ecad.noHierarchyInformation")}</div>
        );
    }

    return (
        <div role="tree" aria-label={t("ecad.schematicHierarchy")}>
            {nodes.map((node) => (
                <TreeNode
                    key={node.sheetPath}
                    node={node}
                    depth={0}
                    expanded={expanded}
                    activePath={activePath}
                    onToggleExpand={toggleExpanded}
                    onSelect={onSelect}
                />
            ))}
        </div>
    );
}

interface TreeNodeProps {
    node: HierarchyNode;
    depth: number;
    expanded: ReadonlySet<string>;
    activePath?: string;
    onToggleExpand: (sheetPath: string) => void;
    onSelect: (node: HierarchyNode) => void;
}

function TreeNode({
    node,
    depth,
    expanded,
    activePath,
    onToggleExpand,
    onSelect,
}: TreeNodeProps) {
    const hasChildren = node.children.length > 0;
    const isExpanded = expanded.has(node.sheetPath);
    const isActive = node.sheetPath === activePath;
    const clickable = !node.missing && node.document !== undefined;

    return (
        <div
            role="treeitem"
            aria-expanded={hasChildren ? isExpanded : undefined}
            aria-selected={isActive}>
            <div
                className="tree-row"
                data-active={isActive}
                data-missing={node.missing}
                tabIndex={clickable ? 0 : -1}
                style={{ paddingLeft: depth * INDENT + 2 }}
                onClick={(event) => {
                    if (!clickable) return;
                    // caret 自己 stopPropagation，这里只剩「整行点击」
                    onSelect(node);
                }}
                onKeyDown={(event) => {
                    if (!clickable) return;
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(node);
                    }
                }}
                title={
                    node.missing
                        ? t("ecad.missingFile") +
                          (node.filename ?? t("ecad.unknown"))
                        : (node.filename ?? node.sheetPath)
                }>
                {/* 层级引导线：每层祖先一条极淡竖线，深一点的层级才看得出从属关系 */}
                {depth > 0 && (
                    <div className="tree-guide" aria-hidden>
                        {Array.from({ length: depth }, (_, index) => (
                            <span
                                key={index}
                                style={{
                                    left: 2 + index * INDENT + INDENT / 2,
                                }}
                            />
                        ))}
                    </div>
                )}
                <span
                    className="tree-caret"
                    onClick={(event) => {
                        event.stopPropagation();
                        if (hasChildren) onToggleExpand(node.sheetPath);
                    }}>
                    {hasChildren ? (isExpanded ? "▾" : "▸") : ""}
                </span>
                <span className="tree-label">{node.name}</span>
                {node.pageNumber !== undefined && (
                    <span className="tree-page">P{node.pageNumber}</span>
                )}
            </div>
            {hasChildren && isExpanded && (
                <div role="group">
                    {node.children.map((child) => (
                        <TreeNode
                            key={child.sheetPath}
                            node={child}
                            depth={depth + 1}
                            expanded={expanded}
                            activePath={activePath}
                            onToggleExpand={onToggleExpand}
                            onSelect={onSelect}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
