import { Vec2 } from "../../ecad-viewer-app/src/base/math";
import type { BoardTheme } from "../../ecad-viewer-app/src/kicad";
import type { KicadPCB } from "../../ecad-viewer-app/src/kicad/board";
import { BoardViewer } from "../../ecad-viewer-app/src/viewers/board/viewer";
import { PcbSelection } from "./pcb-selection";
import type {
    Pcb,
    PcbRenderOptions,
    PcbRoutingPreview,
    PcbViewState,
    RoutingPoint,
    RoutingSnapshot,
} from "./types";

type Copper = {
    layer: string;
    width: number;
    path: Path2D;
};

type Via = {
    layers: readonly string[];
    position: RoutingPoint;
    diameter: number;
};

function coordinate(value: number) {
    return Math.round(value * 1000);
}

function pointKey(point: RoutingPoint) {
    return coordinate(point.x) + ":" + coordinate(point.y);
}

function segmentKey(
    layer: string,
    width: number,
    from: RoutingPoint,
    to: RoutingPoint,
) {
    const points = [pointKey(from), pointKey(to)].sort();

    return [layer, coordinate(width), ...points].join("|");
}

function viaKey(
    position: RoutingPoint,
    diameter: number,
    layers: readonly string[],
) {
    const endpoints = [layers[0], layers.at(-1)].sort();

    return [pointKey(position), coordinate(diameter), ...endpoints].join("|");
}

export class RoutingBoardViewer extends BoardViewer implements PcbRoutingPreview {
    readonly #fixedSegments = new Set<string>();
    readonly #fixedVias = new Set<string>();
    readonly #layerNames = new Map<string, string>();

    #overlay?: HTMLCanvasElement;
    #selection?: PcbSelection;
    #copper: Copper[] = [];
    #vias: Via[] = [];

    constructor(
        canvas: HTMLCanvasElement,
        interactive: boolean,
        theme: BoardTheme,
        private readonly sourceVias: Pcb["vias"],
    ) {
        super(canvas, interactive, theme);
    }

    #indexFixedCopper(): void {
        for (const layer of this.board.layers) {
            if (
                layer.canonical_name?.endsWith(".Cu") &&
                layer.user_name
            ) {
                this.#layerNames.set(layer.user_name, layer.canonical_name);
            }
        }

        for (const segment of this.board.segments) {
            if (!("mid" in segment)) {
                this.#fixedSegments.add(
                    segmentKey(
                        segment.layer,
                        segment.width,
                        segment.start,
                        segment.end,
                    ),
                );
            }
        }

        for (const [index, via] of this.board.vias.entries()) {
            // The board model defaults a missing position to the origin.
            const position = this.sourceVias?.[index]?.at?.position;

            if (
                !Number.isFinite(position?.x) ||
                !Number.isFinite(position?.y) ||
                !Number.isFinite(via.size) ||
                via.size <= 0 ||
                via.layers.length === 0 ||
                via.layers.some((layer) => !layer)
            ) {
                continue;
            }

            this.#fixedVias.add(
                viaKey(via.at.position, via.size, via.layers),
            );
        }
    }

    setSnapshot(snapshot: RoutingSnapshot) {
        if (!this.#overlay) {
            this.#indexFixedCopper();

            this.#overlay = this.canvas.ownerDocument.createElement("canvas");
            // The overlay is itself a <canvas>: reset paint-affecting properties so a
            // host stylesheet rule (e.g. `canvas { background: ... }`) cannot cover the
            // viewer canvas underneath it.
            this.#overlay.style.cssText = "position:absolute;pointer-events:none;display:block;background:transparent;border:0;outline:0;box-shadow:none";
            this.#overlay.setAttribute("aria-hidden", "true");
            this.canvas.after(this.#overlay);
        }

        const copper = new Map<string, Copper>();

        for (const trace of snapshot.traces) {
            const layer = this.#layerNames.get(trace.layer) ?? trace.layer;
            const key = layer + "|" + trace.width;
            let group = copper.get(key);

            if (!group) {
                group = {
                    layer,
                    width: trace.width,
                    path: new Path2D(),
                };
                copper.set(key, group);
            }

            for (let index = 1; index < trace.points.length; index++) {
                const from = trace.points[index - 1];
                const to = trace.points[index];

                if (
                    !from ||
                    !to ||
                    this.#fixedSegments.has(
                        segmentKey(layer, trace.width, from, to),
                    )
                ) {
                    continue;
                }

                group.path.moveTo(from.x, from.y);
                group.path.lineTo(to.x, to.y);
            }
        }

        this.#copper = [...copper.values()];

        const vias = snapshot.vias.map((via) => ({
            ...via,
            layers: via.layers.map(
                (layer) => this.#layerNames.get(layer) ?? layer,
            ),
        }));

        this.#vias = vias.filter(
            (via) =>
                !this.#fixedVias.has(
                    viaKey(via.position, via.diameter, via.layers),
                ),
        );

        this.draw();
    }

    captureView(): PcbViewState {
        const camera = this.viewport.camera;

        return {
            center: {
                x: camera.center.x,
                y: camera.center.y,
            },
            zoom: camera.zoom,
            rotation: camera.rotation.radians,
            layers: new Map(
                this.layer_visibility ??
                    Array.from(
                        this.layers.in_ui_order(),
                        (layer) => [layer.name, layer.visible],
                    ),
            ),
        };
    }

    restoreView(state: PcbViewState) {
        const camera = this.viewport.camera;

        camera.center.set(state.center.x, state.center.y);
        camera.zoom = state.zoom;
        camera.rotation.radians = state.rotation;

        for (const layer of this.layers.in_ui_order()) {
            const visible = state.layers.get(layer.name);

            if (visible !== undefined) {
                layer.visible = visible;
            }
        }

        this.draw();
    }

    #selectionLifetime?: AbortController;
    #disposed = false;

    enableSelection(
        board: KicadPCB,
        originalBoard: Pcb,
        options: PcbRenderOptions["selection"],
        lifetime?: AbortController,
    ) {
        this.#selection = new PcbSelection(
            this,
            board,
            originalBoard,
            this.painter,
            options,
            this.interactive,
            lifetime === undefined,
        );

        this.#selectionLifetime = lifetime;
        return this.#selection;
    }

    override on_click(pos: Vec2, event?: MouseEvent): void {
        if (event?.button === 0 && !this.commentModeEnabled && this.#selectionLifetime && this.#selection) {
            const handled = this.#selection.click(event, {
                canClear: () => this.find_items_under_pos(pos).length === 0,
                notifySelection: true,
            });
            if (!handled) {
                super.on_click(pos, event);
            }
            return;
        }

        super.on_click(pos, event);
        if (event) {
            this.#selection?.click(event);
        }
    }

    protected override on_draw() {
        if (this.#disposed) {
            return;
        }
        super.on_draw();
        this.#selection?.draw();

        const overlay = this.#overlay;
        const ctx = overlay?.getContext("2d");
        const { canvas } = this;

        if (
            !overlay ||
            !ctx ||
            !canvas.clientWidth ||
            !canvas.clientHeight ||
            !this.layers
        ) {
            return;
        }

        const left = canvas.offsetLeft + "px";
        const top = canvas.offsetTop + "px";
        const width = canvas.clientWidth + "px";
        const height = canvas.clientHeight + "px";

        if (overlay.style.left !== left) {
            overlay.style.left = left;
        }

        if (overlay.style.top !== top) {
            overlay.style.top = top;
        }

        if (overlay.style.width !== width) {
            overlay.style.width = width;
        }

        if (overlay.style.height !== height) {
            overlay.style.height = height;
        }

        if (overlay.width !== canvas.width) {
            overlay.width = canvas.width;
        }

        if (overlay.height !== canvas.height) {
            overlay.height = canvas.height;
        }

        ctx.resetTransform();
        ctx.clearRect(0, 0, overlay.width, overlay.height);

        const scaleX = overlay.width / canvas.clientWidth;
        const scaleY = overlay.height / canvas.clientHeight;
        const camera = this.viewport.camera;
        const origin = camera.world_to_screen(new Vec2(0, 0));
        const unitX = camera.world_to_screen(new Vec2(1, 0));
        const unitY = camera.world_to_screen(new Vec2(0, 1));

        ctx.setTransform(
            (unitX.x - origin.x) * scaleX,
            (unitX.y - origin.y) * scaleY,
            (unitY.x - origin.x) * scaleX,
            (unitY.y - origin.y) * scaleY,
            origin.x * scaleX,
            origin.y * scaleY,
        );

        const palette = new Map<string, string>();

        for (const layer of this.layers.in_display_order()) {
            if (layer.visible) {
                palette.set(layer.name, layer.color.to_css());
            }
        }

        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.globalAlpha = 0.85;

        for (const [layer, color] of palette) {
            ctx.strokeStyle = color;

            for (const copper of this.#copper) {
                if (copper.layer !== layer) {
                    continue;
                }

                ctx.lineWidth = copper.width;
                ctx.stroke(copper.path);
            }
        }

        for (const via of this.#vias) {
            const layer = via.layers.find((name) => palette.has(name));
            const color = layer === undefined ? undefined : palette.get(layer);

            if (color === undefined) {
                continue;
            }

            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(
                via.position.x,
                via.position.y,
                via.diameter / 2,
                0,
                Math.PI * 2,
            );
            ctx.fill();
        }
    }

    override dispose() {
        this.#disposed = true;
        this.#selectionLifetime?.abort();
        this.#selectionLifetime = undefined;
        this.#selection?.dispose();
        this.#selection = undefined;

        this.#overlay?.remove();
        this.#overlay = undefined;

        super.dispose();
    }
}
