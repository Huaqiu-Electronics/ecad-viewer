import { selectionKey, selectionOperation, visibleSelectionKeys } from "./selection-operation";
import { Logger } from "../../ecad-viewer-app/src/base/log";
import { BBox, Vec2 } from "../../ecad-viewer-app/src/base/math";
import { Footprint, Pad } from "../../ecad-viewer-app/src/kicad/board";
import type { ArcSegment, KicadPCB, LineSegment, Via } from "../../ecad-viewer-app/src/kicad/board";
import { KiCanvasSelectEvent } from "../../ecad-viewer-app/src/viewers/base/events";
import type { BoardPainter } from "../../ecad-viewer-app/src/viewers/board/painter";
import type { BoardViewer } from "../../ecad-viewer-app/src/viewers/board/viewer";
import { createSelectionCrossingTest } from "./pcb-selection-crossing";
import { focusHighlightedBounds } from "./cross-probe/focus";
import {
    footprintBounds,
    footprintWorldBounds,
    matchesSelection,
    pcbObjectGeometry,
    selectionGeometry,
    visibleBounds,
} from "./pcb-selection-geometry";
import type { SelectionGeometry } from "./pcb-selection-geometry";
import { formatFootprintLayer, footprintLayersAt } from "./pcb-selection-layer-hits";
import type { EntityRef, Pcb, PcbFootprintItem, PcbRenderOptions, PcbSelectionItem, PcbSelectionKind, RendererSelection, RendererSelectionOperation } from "./types";

type SelectionRef = EntityRef<PcbSelectionKind>;
type Entry =
    | { item: PcbFootprintItem; node: Footprint; geometry: SelectionGeometry }
    | { item: Exclude<PcbSelectionItem, PcbFootprintItem>; node: Pad | LineSegment | ArcSegment | Via; geometry: SelectionGeometry };

function objectId(data: { tstamp: string; uuid?: unknown }, index: number): string {
    if (typeof data.uuid === "string" && data.uuid) {
        return data.uuid;
    }
    return data.tstamp || "@index:" + index;
}

type HitMode = "point" | "contained" | "crossing";
type SelectionHit = Entry & { bounds: BBox };
type Gesture = {
    pointerId: number;
    start: Vec2;
    boardAnchor: Vec2;
    pointer: Vec2;
    phase: "pressed" | "dragging";
};
type Options = NonNullable<PcbRenderOptions["selection"]>;

const DRAG_THRESHOLD = 5;
const POINT_TOLERANCE = 2;
const EDGE_PAN_WIDTH = 24;
const EDGE_PAN_SPEED = 600;
const log = new Logger("pcb:selection");

export class PcbSelection implements RendererSelection<PcbSelectionItem> {
    readonly #entries = new Map<string, Entry>();
    readonly #abort = new AbortController();
    readonly #overlay: HTMLCanvasElement;
    readonly #window: Window;
    readonly #crosses: ReturnType<typeof createSelectionCrossingTest>;
    #clickKinds?: ReadonlySet<PcbSelectionKind>;
    #boxKinds = new Set<PcbSelectionKind>(["pcb-footprint"]);
    #selected = new Set<string>();
    #highlighted = new Set<string>();
    focusFootprintId?: string;
    #committing = false;
    #restorePending = false;
    onSelectionApplied?: (shouldFocus: boolean) => void;
    onSelectionDisposed?: () => void;
    #gesture?: Gesture;
    #menu?: HTMLElement;
    #menuAbort?: AbortController;
    #suppressClick = false;
    #frame?: number;
    #panFrame?: number;
    #lastPanTime?: number;

    constructor(
        private readonly viewer: BoardViewer,
        board: KicadPCB,
        originalBoard: Pcb,
        private readonly painter: BoardPainter,
        private readonly options: Options | undefined,
        interactive: boolean,
        private readonly applyLocally = true,
    ) {
        this.#crosses = createSelectionCrossingTest(painter, () => viewer.layers);
        const sources = new Map<string, PcbFootprintItem["data"]>();
        const duplicates = new Set<string>();
        for (const data of originalBoard.footprints ?? []) {
            const id = data.uuid || data.tstamp;
            if (!id) {
                log.warn("Skipping a footprint without a UUID or timestamp");
                continue;
            }
            if (sources.has(id)) {
                duplicates.add(id);
                continue;
            }
            sources.set(id, data);
        }
        for (const footprint of board.footprints) {
            const id = footprint.uuid || footprint.tstamp;
            const data = id ? sources.get(id) : undefined;
            if (!id || !data || duplicates.has(id)) {
                continue;
            }
            this.#addEntry({
                item: { kind: "pcb-footprint", id, reference: footprint.reference, value: footprint.value, data },
                node: footprint,
                geometry: selectionGeometry(footprint, painter),
            });
            footprint.pads.forEach((pad, index) => {
                const padData = data.pads?.[index];
                if (padData) {
                    this.#addEntry({
                        item: { kind: "pcb-pad", id: `${id}/${objectId(padData, index)}`, footprintId: id, reference: footprint.reference, data: padData },
                        node: pad,
                        geometry: pcbObjectGeometry(pad, painter),
                    });
                }
            });
        }
        for (const id of duplicates) {
            log.warn("Skipping duplicate footprint identity", id);
        }
        board.segments.forEach((segment, index) => {
            const data = originalBoard.segments?.[index];
            const netName = board.getNetName(segment.net);
            if (data) {
                this.#addEntry({
                    item: {
                        kind: "pcb-track",
                        id: objectId(data, index),
                        ...(netName ? { netName } : {}),
                        data,
                    },
                    node: segment,
                    geometry: pcbObjectGeometry(segment, painter),
                });
            }
        });
        board.vias.forEach((via, index) => {
            const data = originalBoard.vias?.[index];
            const netName = board.getNetName(via.net);
            if (data) {
                this.#addEntry({
                    item: {
                        kind: "pcb-via",
                        id: objectId(data, index),
                        ...(netName ? { netName } : {}),
                        data,
                    },
                    node: via,
                    geometry: pcbObjectGeometry(via, painter),
                });
            }
        });
        const canvas = viewer.canvas;
        this.#window = canvas.ownerDocument.defaultView ?? window;
        this.#overlay = canvas.ownerDocument.createElement("canvas");
        // The overlay is itself a <canvas>: reset paint-affecting properties so a
        // host stylesheet rule (e.g. `canvas { background: ... }`) cannot cover the
        // viewer canvas underneath it.
        this.#overlay.style.cssText = "position:absolute;pointer-events:none;display:block;background:transparent;border:0;outline:0;box-shadow:none";
        this.#overlay.setAttribute("aria-hidden", "true");
        this.#overlay.dataset.pcbSelectionOverlay = "";
        canvas.after(this.#overlay);
        if (interactive) {
            const { signal } = this.#abort;
            canvas.addEventListener("pointerdown", this.#pointerDown, { signal });
            canvas.addEventListener("lostpointercapture", this.#pointerCancel, { signal });
            canvas.addEventListener("click", this.#discardClick, { signal, capture: true });
            canvas.addEventListener("dblclick", this.#discardClick, { signal, capture: true });
            this.#window.addEventListener("pointermove", this.#pointerMove, { signal });
            this.#window.addEventListener("pointerup", this.#pointerUp, { signal });
            this.#window.addEventListener("pointercancel", this.#pointerCancel, { signal });
            this.#window.addEventListener("keydown", this.#keyDown, { signal, capture: true });
            this.#window.addEventListener("blur", this.#windowBlur, { signal });
        }
    }

    #addEntry(entry: Entry): void {
        this.#entries.set(selectionKey(entry.item), entry);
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
            if (item?.kind === "pcb-footprint") {
                ids.push(item.id);
            }
        }
        return ids;
    }

    setHighlight(ids: readonly string[]): void {
        this.#highlighted = new Set(ids.map((id) => selectionKey({ kind: "pcb-footprint", id })));
        this.#schedule();
    }

    focusHighlight(): boolean | "waiting" {
        return this.#focus(this.#highlighted);
    }

    #focus(keys: ReadonlySet<string>): boolean | "waiting" {
        const boxes: BBox[] = [];
        const textLayers = [...this.viewer.layers.fp_txt_layers()].filter(
            (layer) => layer.visible && (layer.opacity ?? 1) > 0,
        );
        for (const key of keys) {
            const entry = this.#entries.get(key);
            if (!entry || !(entry.node instanceof Footprint)) {
                continue;
            }
            const bounds = footprintWorldBounds(entry.geometry, entry.node.at.position);
            if (bounds) {
                boxes.push(bounds);
            }
            // The painter also measures reference and value fields omitted by hit testing.
            for (const layer of textLayers) {
                const painted = layer.bboxes.get(entry.node);
                if (painted?.valid) {
                    boxes.push(painted);
                }
            }
        }
        return focusHighlightedBounds(this.viewer, "pcb", boxes);
    }

    readItem(ref: SelectionRef): PcbSelectionItem | undefined {
        return this.#entries.get(selectionKey(ref))?.item;
    }

    listItems(): readonly PcbSelectionItem[] {
        return [...this.#entries.values()].map(({ item }) => item);
    }

    setClickSelectionKinds(kinds: readonly PcbSelectionKind[]): void {
        this.#clickKinds = new Set(kinds);
        this.#schedule();
    }

    setBoxSelectionKinds(kinds: readonly PcbSelectionKind[]): void {
        this.#boxKinds = new Set(kinds);
        this.#schedule();
    }

    click(
        event: MouseEvent,
        { canClear, notifySelection = false }: {
            canClear?: () => boolean;
            notifySelection?: boolean;
        } = {},
    ): boolean {
        if (this.viewer.commentModeEnabled || event.button !== 0) {
            return false;
        }
        this.#closeMenu();
        const clickKinds = this.#clickKinds ?? this.#boxKinds;
        if (clickKinds.size === 0) {
            return false;
        }
        const point = this.#screenPoint(event);
        const clickArea = new BBox(
            point.x - POINT_TOLERANCE,
            point.y - POINT_TOLERANCE,
            POINT_TOLERANCE * 2,
            POINT_TOLERANCE * 2,
        );
        const hits = this.#findHits(clickArea, "point", clickKinds, point);
        if (hits.length > 1) {
            this.#chooseItem(hits, point, event, notifySelection);
            return true;
        }
        if (hits.length === 0 && canClear && !canClear()) {
            return false;
        }
        this.#commitClick(hits[0], event, notifySelection && "pad");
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
        const visibleLayers = this.#visibleLayers();
        const camera = this.viewer.viewport.camera;
        ctx.setLineDash([]);
        ctx.strokeStyle = "#42d8ff";
        ctx.fillStyle = "rgba(40, 155, 220, .22)";
        for (const key of visibleSelectionKeys(this.#selected, this.#highlighted)) {
            const entry = this.#entries.get(key);
            const bounds = entry && visibleBounds(entry.geometry, visibleLayers, camera);
            if (bounds) {
                this.#drawBounds(ctx, bounds);
            }
        }
        const gesture = this.#gesture;
        if (gesture?.phase === "dragging") {
            const box = this.#dragBox(gesture);
            ctx.strokeStyle = "#52e8ad";
            ctx.fillStyle = "rgba(33, 170, 119, .15)";
            const hitMode = box.crossing ? "crossing" : "contained";
            const hits = this.#findHits(box.rectangle, hitMode, this.#boxKinds);
            for (const { bounds } of hits) {
                this.#drawBounds(ctx, bounds);
            }
            ctx.setLineDash(box.crossing ? [5, 4] : []);
            this.#drawBounds(ctx, box.rectangle);
        }
    }

    dispose(): void {
        this.#abort.abort();
        this.#closeMenu();
        this.#finishGesture();
        if (this.#frame !== undefined) {
            this.#window.cancelAnimationFrame(this.#frame);
        }
        this.#overlay.remove();
        this.onSelectionDisposed?.();
        this.onSelectionDisposed = undefined;
        this.onSelectionApplied = undefined;
    }

    #visibleLayers(): ReadonlySet<string> {
        const visible = new Set<string>();
        for (const layer of this.viewer.layers.in_display_order()) {
            if (layer.visible && (layer.opacity ?? 1) > 0) {
                visible.add(layer.name);
            }
        }
        return visible;
    }

    #findHits(
        rectangle: BBox,
        mode: HitMode,
        kinds: ReadonlySet<PcbSelectionKind>,
        clickPoint?: Vec2,
    ): SelectionHit[] {
        const visibleLayers = this.#visibleLayers();
        const camera = this.viewer.viewport.camera;
        const requiresContainment = mode === "contained";
        const hits: SelectionHit[] = [];
        for (const entry of this.#entries.values()) {
            if (!kinds.has(entry.item.kind)) {
                continue;
            }
            const visibleBox = visibleBounds(entry.geometry, visibleLayers, camera);
            if (!visibleBox) {
                continue;
            }
            const bounds = requiresContainment && entry.node instanceof Footprint
                ? footprintBounds(entry.geometry, entry.node.at.position, camera)
                : visibleBox;
            const isFootprintClick = clickPoint !== undefined && entry.item.kind === "pcb-footprint";
            const hitBox = isFootprintClick ? new BBox(clickPoint.x, clickPoint.y) : rectangle;
            if (!matchesSelection(bounds, hitBox, !requiresContainment)) {
                continue;
            }

            const needsShapeIntersection = !isFootprintClick && !requiresContainment;
            if (
                needsShapeIntersection &&
                !this.#crosses(entry.node, entry.geometry, visibleLayers, camera, hitBox)
            ) {
                continue;
            }
            hits.push({ ...entry, bounds });
        }
        return hits;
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

    #screenPoint(event: MouseEvent): Vec2 {
        return this.#canvasPoint(new Vec2(event.clientX, event.clientY));
    }

    #canvasPoint(pointer: Vec2): Vec2 {
        const { left, top } = this.viewer.canvas.getBoundingClientRect();
        return new Vec2(pointer.x - left, pointer.y - top);
    }

    #dragBox(gesture: Gesture) {
        const start = this.viewer.viewport.camera.world_to_screen(gesture.boardAnchor);
        const end = this.#canvasPoint(gesture.pointer);
        return {
            rectangle: BBox.from_corners(start.x, start.y, end.x, end.y),
            crossing: end.x < start.x,
        };
    }

    #pointerDown = (event: PointerEvent) => {
        if (!event.isPrimary || event.button !== 0) {
            return;
        }
        this.#suppressClick = false;
        this.#closeMenu();
        if (this.viewer.commentModeEnabled) {
            return;
        }
        const start = this.#screenPoint(event);
        this.#gesture = {
            phase: "pressed",
            pointerId: event.pointerId,
            start,
            boardAnchor: this.viewer.viewport.camera.screen_to_world(start),
            pointer: new Vec2(event.clientX, event.clientY),
        };
    };

    #pointerMove = (event: PointerEvent) => {
        const gesture = this.#gesture;
        if (!gesture || event.pointerId !== gesture.pointerId) {
            return;
        }
        gesture.pointer.set(event.clientX, event.clientY);
        if (gesture.phase === "pressed" && gesture.start.sub(this.#screenPoint(event)).magnitude >= DRAG_THRESHOLD) {
            gesture.phase = "dragging";
            this.viewer.canvas.setPointerCapture(event.pointerId);
            this.#suppressClick = true;
            if (this.#boxKinds.size > 0) {
                this.options?.onDragStart?.();
            }
        }
        if (gesture.phase === "dragging") {
            this.#schedule();
            if (this.#panFrame === undefined) {
                this.#panFrame = this.#window.requestAnimationFrame(this.#panAtEdge);
            }
        }
    };

    #pointerUp = (event: PointerEvent) => {
        const gesture = this.#gesture;
        if (!gesture || gesture.pointerId !== event.pointerId) {
            return;
        }
        gesture.pointer.set(event.clientX, event.clientY);
        const dragged = gesture.phase === "dragging" || gesture.start.sub(this.#screenPoint(event)).magnitude >= DRAG_THRESHOLD;
        this.#finishGesture();
        if (!dragged || this.viewer.commentModeEnabled) {
            return;
        }

        this.#suppressClick = true;
        const { rectangle, crossing } = this.#dragBox(gesture);
        if (this.#boxKinds.size === 0) {
            return;
        }
        if (gesture.phase === "pressed") {
            this.options?.onDragStart?.();
        }
        const hitMode = crossing ? "crossing" : "contained";
        const hits = this.#findHits(rectangle, hitMode, this.#boxKinds);
        this.#commit(hits.map(({ item }) => item), event);
    };

    #panAtEdge = (time: number) => {
        this.#panFrame = undefined;
        const gesture = this.#gesture;
        if (gesture?.phase !== "dragging" || this.viewer.commentModeEnabled) {
            this.#lastPanTime = undefined;
            return;
        }
        const canvas = this.viewer.canvas;
        const point = this.#canvasPoint(gesture.pointer);
        const { clientWidth: width, clientHeight: height } = canvas;
        const edge = Math.min(EDGE_PAN_WIDTH, width / 4, height / 4);
        if (edge <= 0 || point.x < 0 || point.x > width || point.y < 0 || point.y > height) {
            this.#lastPanTime = undefined;
            return;
        }
        const dx = (Math.max(0, point.x - width + edge) - Math.max(0, edge - point.x)) / edge;
        const dy = (Math.max(0, point.y - height + edge) - Math.max(0, edge - point.y)) / edge;
        if (dx === 0 && dy === 0) {
            this.#lastPanTime = undefined;
            return;
        }
        const elapsed = Math.min(32, time - (this.#lastPanTime ?? time));
        this.#lastPanTime = time;
        if (elapsed > 0) {
            const camera = this.viewer.viewport.camera;
            camera.translate(new Vec2(dx, dy).multiply(elapsed * EDGE_PAN_SPEED / 1000 / camera.zoom));
            this.viewer.draw();
        }
        this.#panFrame = this.#window.requestAnimationFrame(this.#panAtEdge);
    };

    #pointerCancel = (event: PointerEvent) => {
        if (this.#gesture?.pointerId === event.pointerId) {
            this.cancelGesture();
        }
    };

    #windowBlur = () => this.cancelGesture();

    #keyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || (!this.#gesture && !this.#menu)) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.cancelGesture();
    };

    cancelGesture(): void {
        this.#closeMenu();
        if (this.#gesture) {
            this.#suppressClick = true;
            this.#finishGesture();
        }
    }

    #finishGesture(): void {
        const gesture = this.#gesture;
        this.#gesture = undefined;
        this.#lastPanTime = undefined;
        if (this.#panFrame !== undefined) {
            this.#window.cancelAnimationFrame(this.#panFrame);
            this.#panFrame = undefined;
        }
        const canvas = this.viewer.canvas;
        if (gesture && canvas.hasPointerCapture(gesture.pointerId)) {
            canvas.releasePointerCapture(gesture.pointerId);
        }
        this.#schedule();
    }

    #discardClick = (event: MouseEvent) => {
        if (this.#suppressClick && event.detail !== 0) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    };

    #commit(items: readonly PcbSelectionItem[], event: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">): void {
        const operation = selectionOperation(items, event, this.#selected, this.#entries);
        if (!operation) {
            return;
        }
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
     * echo it back through `applySelection()`; a host that only listens to
     * `onCommit` still gets its selection drawn. An explicit
     * `applySelection()` call afterwards keeps the last word.
     */
    #applyLocally(operation: RendererSelectionOperation<PcbSelectionItem>): void {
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

    #commitClick(
        entry: Entry | undefined,
        event: MouseEvent,
        inspection: false | "selected-object" | "pad",
    ): void {
        const removing = event.shiftKey && (event.ctrlKey || event.metaKey);
        if (inspection && !removing && (entry || (!event.shiftKey && !event.ctrlKey && !event.metaKey))) {
            const node = entry?.node;
            const selectedItem = inspection === "pad" && node instanceof Footprint
                ? this.#padUnderPointer(node, event) ?? node
                : node ?? null;
            this.viewer.dispatchEvent(new KiCanvasSelectEvent({ item: selectedItem, previous: null }));
        }
        // Only a pointer pick has a focus item. Box selections use the whole group.
        if (entry?.item.kind === "pcb-footprint") {
            this.focusFootprintId = entry.item.id;
        }
        try {
            this.#commit(entry ? [entry.item] : [], event);
        } finally {
            this.focusFootprintId = undefined;
        }
    }

    #padUnderPointer(footprint: Footprint, event: MouseEvent): Pad | undefined {
        const position = this.viewer.viewport.camera.screen_to_world(this.#screenPoint(event));
        for (const { item } of this.viewer.find_items_under_pos(position)) {
            if (item instanceof Pad && item.parent === footprint) {
                return item;
            }
        }
        return undefined;
    }

    #chooseItem(
        candidates: readonly Entry[],
        screenPoint: Vec2,
        event: MouseEvent,
        notifySelection: boolean,
    ): void {
        const document = this.viewer.canvas.ownerDocument;
        const layersAtPoint = footprintLayersAt(
            this.painter,
            this.viewer.layers,
            this.viewer.viewport.camera.screen_to_world(screenPoint),
            document.createElement("canvas").getContext("2d"),
        );
        const menu = document.createElement("div");
        menu.setAttribute("role", "group");
        menu.setAttribute("aria-label", "PCB selection");
        menu.style.cssText = "position:fixed;z-index:1000;display:grid;gap:2px;padding:4px;background:var(--panel-popover-bg,#fff);color:var(--panel-text,#1f2328);border:1px solid var(--panel-line-strong,#c8c8c8);border-radius:6px;box-shadow:0 6px 20px rgba(0,0,0,.35);max-width:calc(100vw - 16px);max-height:40vh;overflow:auto";
        this.#menu = menu;
        this.#menuAbort = new AbortController();
        const { signal } = this.#menuAbort;
        for (const candidate of candidates) {
            const { item, node } = candidate;
            const button = document.createElement("button");
            button.type = "button";
            button.style.cssText = "display:grid;gap:2px;min-width:0;padding:5px 8px;text-align:left;overflow-wrap:anywhere;background:transparent;color:inherit;border:0;border-radius:4px;font:inherit;font-size:12px;cursor:pointer";
            button.addEventListener("pointerenter", () => {
                button.style.background = "var(--panel-hover)";
            }, { signal });
            button.addEventListener("pointerleave", () => {
                button.style.background = "transparent";
            }, { signal });
            const title = document.createElement("span");
            const details = document.createElement("small");
            details.style.color = "var(--panel-text-faint)";
            details.style.fontSize = "11px";
            switch (item.kind) {
                case "pcb-footprint": {
                    title.textContent = [item.reference || item.id, item.value].filter(Boolean).join(" ");
                    if (node instanceof Footprint) {
                        const side = node.layer === "F.Cu" ? "顶面" : node.layer === "B.Cu" ? "底面" : node.layer;
                        const layers = layersAtPoint(node).map(formatFootprintLayer);
                        details.textContent = [side, layers.join("、")].filter(Boolean).join(" · ");
                    }
                    break;
                }
                case "pcb-track": {
                    title.textContent = "Track · " + item.data.layer;
                    details.textContent = [item.netName, item.data.width + " mm"].filter(Boolean).join(" · ");
                    break;
                }
                case "pcb-pad": {
                    title.textContent = (item.reference || "Footprint") + " pad " + (item.data.number || "unnumbered");
                    details.textContent = item.data.layers?.join(", ") ?? "";
                    break;
                }
                case "pcb-via": {
                    title.textContent = item.netName ? "Via · " + item.netName : "Via";
                    details.textContent = item.data.layers?.join(", ") ?? "";
                    break;
                }
            }
            button.append(title, details);
            button.addEventListener("click", () => {
                this.#closeMenu();
                const inspection = notifySelection ? "pad" : node instanceof Footprint && "selected-object";
                this.#commitClick(candidate, event, inspection);
            }, { signal });
            menu.append(button);
        }
        // Append inside .ecad-root so the menu inherits the --panel-* theme
        // tokens; position:fixed still anchors it to the viewport.
        const root = this.viewer.canvas.closest(".ecad-root") ?? document.body;
        root.append(menu);
        menu.style.left = Math.max(0, Math.min(event.clientX, this.#window.innerWidth - menu.offsetWidth)) + "px";
        menu.style.top = Math.max(0, Math.min(event.clientY, this.#window.innerHeight - menu.offsetHeight)) + "px";
        menu.querySelector("button")?.focus();
        document.addEventListener("pointerdown", (next) => {
            if (!(next.target instanceof Node) || !menu.contains(next.target)) {
                this.#closeMenu();
            }
        }, { signal, capture: true });
    }

    #closeMenu(): void {
        this.#menuAbort?.abort();
        this.#menuAbort = undefined;
        this.#menu?.remove();
        this.#menu = undefined;
    }
}
