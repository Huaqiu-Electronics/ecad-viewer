import { selectionKey, selectionOperation, visibleSelectionKeys } from "./selection-operation";
import { focusHighlightedBounds } from "./cross-probe/focus";
import { Logger } from "../../ecad-viewer-app/src/base/log";
import { BBox, Vec2 } from "../../ecad-viewer-app/src/base/math";
import type { Camera2 } from "../../ecad-viewer-app/src/base/math";
import type { KicadSch } from "../../ecad-viewer-app/src/kicad/schematic";
import type { SchematicPainter } from "../../ecad-viewer-app/src/viewers/schematic/painter";
import { SchematicViewer } from "../../ecad-viewer-app/src/viewers/schematic/viewer";
import type {
    EntityRef,
    RendererSelection,
    RendererSelectionOperation,
    Schematic,
    SchematicLabelItem,
    SchematicRenderOptions,
    SchematicSelectionItem,
    SchematicSelectionKind,
} from "./types";

type SelectionRef = EntityRef<SchematicSelectionKind>;
type Entry = {
    item: SchematicSelectionItem;
    /** Model item that owns the bounding boxes in the view layers. */
    node: object;
    /** Layers the painter draws the item on; empty when it has no painter. */
    layers: readonly string[];
};
type HitMode = "point" | "contained" | "crossing";
type Gesture = {
    pointerId: number;
    /** Pointer position in canvas pixels where the gesture started. */
    start: Vec2;
    /** World position under the pointer when the gesture started. */
    anchor: Vec2;
    /** Latest pointer position in client pixels. */
    pointer: Vec2;
    phase: "pressed" | "dragging";
};
type Options = NonNullable<SchematicRenderOptions["selection"]> & { onDragStart?(): void };

const DRAG_THRESHOLD = 5;
const POINT_TOLERANCE = 3;
/**
 * Which kind wins when a click lands on several items at once, most specific
 * first. Ties within a kind go to the smallest box.
 */
const HIT_ORDER: readonly SchematicSelectionKind[] = [
    "sch-junction",
    "sch-no-connect",
    "sch-label",
    "sch-wire",
    "sch-bus",
    "sch-sheet",
    "sch-symbol",
];
const log = new Logger("sch:selection");

function identity(data: { uuid?: string } | undefined, index: number): string {
    return data?.uuid || "@index:" + index;
}


function contains(outer: BBox, inner: BBox): boolean {
    return outer.x <= inner.x && outer.x2 >= inner.x2 && outer.y <= inner.y && outer.y2 >= inner.y2;
}

function overlaps(a: BBox, b: BBox): boolean {
    return a.x <= b.x2 && a.x2 >= b.x && a.y <= b.y2 && a.y2 >= b.y;
}

/**
 * Multi-item selection for a rendered schematic.
 *
 * Unlike the PCB selection this does not rebuild item geometry: the schematic
 * painter already records a world-space bounding box per item and per view
 * layer while painting, which is exactly what the click, box-selection, and
 * highlight code needs. The entries therefore only keep the POD item, the
 * model node that owns the boxes, and the layers to read them from — so a
 * repaint (which recreates the layer set and its bboxes) stays in sync without
 * any extra bookkeeping.
 */
export class SchematicSelection implements RendererSelection<SchematicSelectionItem> {
    readonly #entries = new Map<string, Entry>();
    readonly #abort = new AbortController();
    readonly #overlay: HTMLCanvasElement;
    readonly #window: Window;
    #kinds = new Set<SchematicSelectionKind>(HIT_ORDER);
    #clickKinds?: ReadonlySet<SchematicSelectionKind>;
    #selected = new Set<string>();
    #highlighted = new Set<string>();
    #committing = false;
    #restorePending = false;
    onSelectionApplied?: (shouldFocus: boolean) => void;
    onSelectionDisposed?: () => void;
    #gesture?: Gesture;
    #suppressClick = false;
    #frame?: number;

    constructor(
        private readonly viewer: SchematicViewer,
        sch: KicadSch,
        original: Schematic,
        private readonly painter: SchematicPainter,
        private readonly options: Options | undefined,
        interactive: boolean,
        private readonly applyLocally = true,
    ) {
        for (const [index, data] of (original.symbols ?? []).entries()) {
            const symbol = sch.symbols.get(data.uuid);
            if (!symbol) {
                log.warn("Skipping a symbol without a matching instance", data.uuid);
                continue;
            }
            this.#addEntry(symbol, {
                kind: "sch-symbol",
                id: identity(data, index),
                reference: symbol.reference,
                value: symbol.value,
                data,
            });
        }
        for (const [index, node] of sch.wires.entries()) {
            const data = original.wires?.[index];
            if (data) {
                this.#addEntry(node, { kind: "sch-wire", id: identity(data, index), data });
            }
        }
        for (const [index, node] of sch.buses.entries()) {
            const data = original.buses?.[index];
            if (data) {
                this.#addEntry(node, { kind: "sch-bus", id: identity(data, index), data });
            }
        }
        for (const [index, node] of sch.junctions.entries()) {
            const data = original.junctions?.[index];
            if (data) {
                this.#addEntry(node, { kind: "sch-junction", id: identity(data, index), data });
            }
        }
        for (const [index, node] of sch.no_connects.entries()) {
            const data = original.no_connects?.[index];
            if (data) {
                this.#addEntry(node, { kind: "sch-no-connect", id: identity(data, index), data });
            }
        }
        this.#addLabels(sch.net_labels, original.net_labels);
        this.#addLabels(sch.global_labels, original.global_labels);
        this.#addLabels(sch.hierarchical_labels, original.hierarchical_labels);
        for (const [index, node] of sch.sheets.entries()) {
            const data = original.sheets?.[index];
            if (data) {
                this.#addEntry(node, {
                    kind: "sch-sheet",
                    id: identity(data, index),
                    name: node.sheetname ?? "",
                    sheetFile: node.sheetfile,
                    data,
                });
            }
        }

        const canvas = viewer.canvas;
        this.#window = canvas.ownerDocument.defaultView ?? window;
        this.#overlay = canvas.ownerDocument.createElement("canvas");
        // The overlay is itself a <canvas>: reset paint-affecting properties so a
        // host stylesheet rule (e.g. `canvas { background: ... }`) cannot cover the
        // viewer canvas underneath it.
        this.#overlay.style.cssText = "position:absolute;pointer-events:none;display:block;background:transparent;border:0;outline:0;box-shadow:none";
        this.#overlay.setAttribute("aria-hidden", "true");
        this.#overlay.dataset.schematicSelectionOverlay = "";
        canvas.after(this.#overlay);
        if (interactive) {
            const { signal } = this.#abort;
            canvas.addEventListener("pointerdown", this.#pointerDown, { signal });
            canvas.addEventListener("lostpointercapture", this.#pointerCancel, { signal });
            this.#window.addEventListener("pointermove", this.#pointerMove, { signal });
            this.#window.addEventListener("pointerup", this.#pointerUp, { signal });
            this.#window.addEventListener("pointercancel", this.#pointerCancel, { signal });
            this.#window.addEventListener("keydown", this.#keyDown, { signal, capture: true });
            this.#window.addEventListener("blur", this.#windowBlur, { signal });
        }
    }

    #addEntry(node: object, item: SchematicSelectionItem): void {
        const key = selectionKey(item);
        if (this.#entries.has(key)) {
            log.warn("Skipping duplicate schematic item identity", key);
            return;
        }
        this.#entries.set(key, { item, node, layers: this.painter.layers_for(node) });
    }

    #addLabels(
        nodes: readonly { uuid?: string; text: string }[],
        data: readonly SchematicLabelItem["data"][] | undefined,
    ): void {
        for (const [index, node] of nodes.entries()) {
            const label = data?.[index];
            if (label) {
                this.#addEntry(node, {
                    kind: "sch-label",
                    id: identity(label, index),
                    text: node.text,
                    data: label,
                });
            }
        }
    }

    onRestoreFocus?: () => void;

    restoreSelection(items: readonly SelectionRef[]): void {
        this.#selected = new Set(items.map(selectionKey));
        this.#schedule();
        this.#restorePending = true;
        this.#tryRestoreSelection();
        this.onSelectionApplied?.(true);
    }

    #tryRestoreSelection(): void {
        const result = this.#focus(this.#selected);
        this.#restorePending = result === "waiting";
        if (result === true) {
            this.onRestoreFocus?.();
        }
    }

    applySelection(items: readonly SelectionRef[]): void {
        this.#restorePending = false;
        this.#selected = new Set(items.map(selectionKey));
        this.#schedule();
        this.onSelectionApplied?.(this.#committing);
    }

    clearLocalSelection(): void {
        this.#restorePending = false;
        this.#selected.clear();
        this.#schedule();
    }

    selectedComponentIds(): string[] {
        const ids: string[] = [];
        for (const key of this.#selected) {
            const item = this.#entries.get(key)?.item;
            if (item?.kind === "sch-symbol") {
                ids.push(item.id);
            }
        }
        return ids;
    }

    focusHighlight(focusSymbolId?: string): boolean | "waiting" {
        return this.#focus(this.#highlighted, focusSymbolId);
    }

    #focus(keys: ReadonlySet<string>, focusSymbolId?: string): boolean | "waiting" {
        const boxes: BBox[] = [];
        let focusPoint: Vec2 | undefined;
        for (const key of keys) {
            const entry = this.#entries.get(key);
            const bounds = entry && this.#worldBounds(entry);
            if (bounds) {
                boxes.push(bounds);
                if (entry.item.id === focusSymbolId) {
                    focusPoint = bounds.center;
                }
            }
        }
        return focusHighlightedBounds(this.viewer, "schematic", boxes, focusPoint);
    }

    setHighlight(ids: readonly string[]): void {
        this.#highlighted = new Set(ids.map((id) => selectionKey({ kind: "sch-symbol", id })));
        this.#schedule();
    }

    readItem(ref: SelectionRef): SchematicSelectionItem | undefined {
        return this.#entries.get(selectionKey(ref))?.item;
    }

    listItems(): readonly SchematicSelectionItem[] {
        return [...this.#entries.values()].map(({ item }) => item);
    }

    setClickSelectionKinds(kinds: readonly SchematicSelectionKind[]): void {
        this.#clickKinds = new Set(kinds);
    }

    setBoxSelectionKinds(kinds: readonly SchematicSelectionKind[]): void {
        this.#kinds = new Set(kinds);
        this.#schedule();
    }

    click(event: MouseEvent, canClear?: () => boolean): boolean {
        if (this.viewer.commentModeEnabled || event.button !== 0) {
            return false;
        }
        // A box drag ends with a synthetic click; that gesture already committed.
        if (this.#suppressClick) {
            this.#suppressClick = false;
            return true;
        }
        const clickKinds = this.#clickKinds ?? this.#kinds;
        if (clickKinds.size === 0) {
            return false;
        }
        const point = this.#canvasPoint(new Vec2(event.clientX, event.clientY));
        const best = this.#hits(new BBox(point.x, point.y), "point", clickKinds)[0];
        if (!best && canClear && !canClear()) {
            return false;
        }
        this.#commit(best ? [best.item] : [], event);
        return true;
    }

    draw(): void {
        if (this.#restorePending) {
            this.#tryRestoreSelection();
        }
        const overlay = this.#overlay;
        const canvas = this.viewer.canvas;
        const ctx = overlay.getContext("2d");
        if (!ctx || !canvas.clientWidth || !canvas.clientHeight) {
            return;
        }
        overlay.style.left = canvas.offsetLeft + "px";
        overlay.style.top = canvas.offsetTop + "px";
        overlay.style.width = canvas.clientWidth + "px";
        overlay.style.height = canvas.clientHeight + "px";
        if (overlay.width !== canvas.width) {
            overlay.width = canvas.width;
        }
        if (overlay.height !== canvas.height) {
            overlay.height = canvas.height;
        }
        ctx.resetTransform();
        ctx.clearRect(0, 0, overlay.width, overlay.height);
        ctx.setTransform(overlay.width / canvas.clientWidth, 0, 0, overlay.height / canvas.clientHeight, 0, 0);
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);
        const camera = this.viewer.viewport.camera;
        ctx.strokeStyle = "#42d8ff";
        ctx.fillStyle = "rgba(40, 155, 220, .22)";
        for (const key of visibleSelectionKeys(this.#selected, this.#highlighted)) {
            const entry = this.#entries.get(key);
            const bounds = entry && this.#screenBounds(entry, camera);
            if (bounds) {
                this.#drawBounds(ctx, bounds);
            }
        }
        const gesture = this.#gesture;
        if (gesture?.phase === "dragging") {
            const box = this.#dragBox(gesture, camera);
            ctx.strokeStyle = "#52e8ad";
            ctx.fillStyle = "rgba(33, 170, 119, .15)";
            for (const { bounds } of this.#hits(box.rectangle, box.crossing ? "crossing" : "contained")) {
                this.#drawBounds(ctx, bounds);
            }
            ctx.setLineDash(box.crossing ? [5, 4] : []);
            this.#drawBounds(ctx, box.rectangle);
        }
    }

    dispose(): void {
        this.#abort.abort();
        this.#finishGesture();
        if (this.#frame !== undefined) {
            this.#window.cancelAnimationFrame(this.#frame);
            this.#frame = undefined;
        }
        this.#overlay.remove();
        this.onSelectionDisposed?.();
        this.onSelectionDisposed = undefined;
        this.onSelectionApplied = undefined;
    }

    /**
     * World-space bounds of an item: the union of its bounding boxes on the
     * layers that are currently visible. Empty layers (a painter that draws
     * nothing for this item on that layer) report an invalid box and are
     * ignored.
     */
    #worldBounds(entry: Entry): BBox | undefined {
        let bounds: BBox | undefined;
        for (const name of entry.layers) {
            const layer = this.viewer.layers.by_name(name);
            // `:Interactive` is a hit-test layer with no pixels of its own.
            if (!layer?.visible) {
                continue;
            }
            const box = layer.bboxes.get(entry.node);
            if (!box?.valid) {
                continue;
            }
            bounds = bounds ? BBox.combine([bounds, box]) : box;
        }
        return bounds;
    }

    #screenBounds(entry: Entry, camera: Camera2): BBox | undefined {
        const bounds = this.#worldBounds(entry);
        if (!bounds) {
            return;
        }
        const start = camera.world_to_screen(new Vec2(bounds.x, bounds.y));
        const end = camera.world_to_screen(new Vec2(bounds.x2, bounds.y2));
        return BBox.from_corners(start.x, start.y, end.x, end.y);
    }

    #hits(rectangle: BBox, mode: HitMode, kinds: ReadonlySet<SchematicSelectionKind> = this.#kinds) {
        const camera = this.viewer.viewport.camera;
        const hits = [];
        for (const entry of this.#entries.values()) {
            if (!kinds.has(entry.item.kind)) {
                continue;
            }
            const bounds = this.#screenBounds(entry, camera);
            if (!bounds) {
                continue;
            }
            const hit = mode === "point"
                ? bounds.grow(POINT_TOLERANCE).contains_point(rectangle.start)
                : mode === "contained"
                    ? contains(rectangle, bounds)
                    : overlaps(rectangle, bounds);
            if (hit) {
                hits.push({
                    item: entry.item,
                    bounds,
                    rank: HIT_ORDER.indexOf(entry.item.kind),
                    area: bounds.w * bounds.h,
                });
            }
        }
        return hits.sort((a, b) => a.rank - b.rank || a.area - b.area);
    }

    #schedule(): void {
        if (this.#abort.signal.aborted || this.#frame !== undefined) {
            return;
        }
        this.#frame = this.#window.requestAnimationFrame(() => {
            this.#frame = undefined;
            this.draw();
        });
    }

    #drawBounds(ctx: CanvasRenderingContext2D, bounds: BBox): void {
        ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
        ctx.strokeRect(bounds.x, bounds.y, bounds.w, bounds.h);
    }

    #canvasPoint(pointer: Vec2): Vec2 {
        const { left, top } = this.viewer.canvas.getBoundingClientRect();
        return new Vec2(pointer.x - left, pointer.y - top);
    }

    #dragBox(gesture: Gesture, camera: Camera2) {
        const start = camera.world_to_screen(gesture.anchor);
        const end = this.#canvasPoint(gesture.pointer);
        return {
            rectangle: BBox.from_corners(start.x, start.y, end.x, end.y),
            // Right-to-left drags use crossing selection, like the PCB viewer.
            crossing: end.x < start.x,
        };
    }

    #pointerDown = (event: PointerEvent) => {
        if (!event.isPrimary || event.button !== 0) {
            return;
        }
        this.#suppressClick = false;
        if (this.viewer.commentModeEnabled) {
            return;
        }
        const start = this.#canvasPoint(new Vec2(event.clientX, event.clientY));
        this.#gesture = {
            phase: "pressed",
            pointerId: event.pointerId,
            start,
            anchor: this.viewer.viewport.camera.screen_to_world(start),
            pointer: new Vec2(event.clientX, event.clientY),
        };
    };

    #pointerMove = (event: PointerEvent) => {
        const gesture = this.#gesture;
        if (!gesture || event.pointerId !== gesture.pointerId) {
            return;
        }
        gesture.pointer.set(event.clientX, event.clientY);
        if (gesture.phase === "pressed" && gesture.start.sub(this.#canvasPoint(gesture.pointer)).magnitude >= DRAG_THRESHOLD) {
            gesture.phase = "dragging";
            this.viewer.canvas.setPointerCapture(event.pointerId);
            this.#suppressClick = true;
            if (this.#kinds.size > 0) {
                this.options?.onDragStart?.();
            }
        }
        if (gesture.phase === "dragging") {
            this.#schedule();
        }
    };

    #pointerUp = (event: PointerEvent) => {
        const gesture = this.#gesture;
        if (!gesture || gesture.pointerId !== event.pointerId) {
            return;
        }
        gesture.pointer.set(event.clientX, event.clientY);
        const dragged = gesture.phase === "dragging" || gesture.start.sub(this.#canvasPoint(gesture.pointer)).magnitude >= DRAG_THRESHOLD;
        this.#finishGesture();
        if (!dragged || this.viewer.commentModeEnabled) {
            return;
        }
        this.#suppressClick = true;
        const { rectangle, crossing } = this.#dragBox(gesture, this.viewer.viewport.camera);
        if (this.#kinds.size === 0) {
            return;
        }
        if (gesture.phase === "pressed") {
            this.options?.onDragStart?.();
        }
        this.#commit(this.#hits(rectangle, crossing ? "crossing" : "contained").map(({ item }) => item), event);
    };

    #pointerCancel = (event: PointerEvent) => {
        if (this.#gesture?.pointerId === event.pointerId) {
            this.cancelGesture();
        }
    };

    #windowBlur = () => this.cancelGesture();

    #keyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || !this.#gesture) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.cancelGesture();
    };

    cancelGesture(): void {
        if (this.#gesture) {
            this.#suppressClick = true;
            this.#finishGesture();
        }
    }

    #finishGesture(): void {
        const gesture = this.#gesture;
        this.#gesture = undefined;
        const canvas = this.viewer.canvas;
        if (gesture && canvas.hasPointerCapture(gesture.pointerId)) {
            canvas.releasePointerCapture(gesture.pointerId);
        }
        this.#schedule();
    }

    #commit(items: readonly SchematicSelectionItem[], event: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">): void {
        const operation = selectionOperation(items, event, this.#selected, this.#entries);
        if (!operation) {
            return;
        }
        // A connected host applies accepted selections; hidden viewers must not re-highlight themselves.
        if (this.applyLocally) {
            this.#applyLocally(operation);
            this.options?.onCommit(operation);
            return;
        }
        // DSH applies the accepted selection synchronously inside onCommit.
        this.#committing = true;
        try {
            this.options?.onCommit(operation);
        } finally {
            this.#committing = false;
        }
    }

    /**
     * Highlight what was just committed instead of waiting for the host to
     * echo it back: a host that only listens to `onCommit` (to show a status
     * line, say) would otherwise never see its own selection drawn. Hosts that
     * do echo through `applySelection()` still have the last word.
     */
    #applyLocally(operation: RendererSelectionOperation<SchematicSelectionItem>): void {
        const refs = (operation.items as readonly SelectionRef[]).map(selectionKey);
        switch (operation.mode) {
            case "replace":
                this.#selected = new Set(refs);
                break;
            case "add":
                this.#selected = new Set([...this.#selected, ...refs]);
                break;
            case "remove": {
                const removed = new Set(refs);
                this.#selected = new Set([...this.#selected].filter((key) => !removed.has(key)));
                break;
            }
        }
        this.#schedule();
        this.onSelectionApplied?.(true);
    }
}

/**
 * Schematic viewer that hands clicks and redraws to a `SchematicSelection`.
 *
 * The upstream viewer paints a single-item highlight box and dispatches a
 * `KiCanvasSelectEvent` on click. With a selection attached the multi-item
 * selection owns both, so the inherited click handler is skipped — otherwise
 * hosts would see two competing selections and a stale blue box under the
 * overlay.
 */
export class SchematicSelectionViewer extends SchematicViewer {
    #selection?: SchematicSelection;
    #selectionLifetime?: AbortController;
    #disposed = false;

    enableSelection(
        sch: KicadSch,
        original: Schematic,
        options: Options | undefined,
        lifetime?: AbortController,
    ): SchematicSelection {
        this.#selection = new SchematicSelection(
            this,
            sch,
            original,
            this.painter,
            options,
            this.interactive,
            lifetime === undefined,
        );
        this.#selectionLifetime = lifetime;
        return this.#selection;
    }

    override on_click(pos: Vec2, event?: MouseEvent): void {
        const selection = this.#selection;
        // Comment mode places pins instead of selecting; keep the inherited path.
        if (!selection || this.commentModeEnabled) {
            super.on_click(pos);
            return;
        }
        if (event && this.#selectionLifetime) {
            const handled = selection.click(event, () => !this.find_item(pos).item);
            if (!handled) {
                super.on_click(pos);
            }
        } else if (event) {
            selection.click(event);
        }
    }

    protected override on_draw(): void {
        if (this.#disposed) {
            return;
        }
        super.on_draw();
        this.#selection?.draw();
    }

    override dispose(): void {
        this.#disposed = true;
        this.#selectionLifetime?.abort();
        this.#selectionLifetime = undefined;
        this.#selection?.dispose();
        this.#selection = undefined;
        super.dispose();
    }
}
