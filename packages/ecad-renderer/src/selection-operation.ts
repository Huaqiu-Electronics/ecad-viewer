import type { EntityRef, RendererSelectionOperation } from "./types";

export function selectionKey(ref: EntityRef): string {
    return `${ref.kind}:${ref.id}`;
}

export function visibleSelectionKeys(
    selected: ReadonlySet<string>,
    highlighted: ReadonlySet<string>,
): ReadonlySet<string> {
    if (selected.size === 0) {
        return highlighted;
    }
    if (highlighted.size === 0) {
        return selected;
    }
    return new Set([...selected, ...highlighted]);
}

export function selectionOperation<Item extends EntityRef>(
    hits: readonly Item[],
    event: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">,
    selected: ReadonlySet<string>,
    entries: ReadonlyMap<string, { readonly item: Item }>,
): RendererSelectionOperation<Item> | undefined {
    if (!event.ctrlKey && !event.metaKey) {
        return { mode: event.shiftKey ? "add" : "replace", items: hits };
    }
    if (hits.length === 0) {
        return;
    }
    if (event.shiftKey) {
        return { mode: "remove", items: hits.map(({ kind, id }) => ({ kind, id })) };
    }

    // A box can add and remove in one gesture. Publish one snapshot so existing
    // hosts never see a partial selection or need a new operation mode.
    const toggled = new Map(hits.map(item => [selectionKey(item), item]));
    const items: Item[] = [];
    for (const key of selected) {
        if (toggled.delete(key)) {
            continue;
        }
        const entry = entries.get(key);
        if (entry) {
            items.push(entry.item);
        }
    }
    items.push(...toggled.values());
    return { mode: "replace", items };
}
