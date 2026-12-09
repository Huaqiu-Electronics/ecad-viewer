import type { boardProto, schematicProto } from "@huaqiu/kicad-sexpr-parser";

export type Pcb = boardProto.I_KicadPCB;
export type Footprint = boardProto.I_Footprint;
export type Schematic = schematicProto.I_KicadSch;
export type Symbol = schematicProto.I_LibSymbol;
export interface RenderOptions { canvas?: HTMLCanvasElement; container?: HTMLElement; interactive?: boolean; }
export interface RenderResult<TViewer = unknown> { canvas: HTMLCanvasElement; viewer: TViewer; dispose(): void; }
export interface RoutingPoint { readonly x: number; readonly y: number; }
export interface RoutingSnapshot {
    readonly traces: readonly { readonly layer: string; readonly width: number; readonly points: readonly RoutingPoint[] }[];
    readonly vias: readonly { readonly layers: readonly string[]; readonly diameter: number; readonly position: RoutingPoint }[];
}
export interface PcbViewState {
    readonly center: RoutingPoint;
    readonly zoom: number;
    readonly rotation: number;
    readonly layers: ReadonlyMap<string, boolean>;
}
export interface PcbRoutingPreview {
    setSnapshot(snapshot: RoutingSnapshot): void;
    captureView(): PcbViewState;
    restoreView(state: PcbViewState): void;
}
export interface PcbRenderResult<TViewer = unknown> extends RenderResult<TViewer> {
    routing: PcbRoutingPreview;
    selection?: RendererSelection<PcbSelectionItem>;
}

export interface EntityRef<Kind extends string = string> {
    readonly kind: Kind;
    readonly id: string;
}
export interface SelectionItem<Kind extends string, Data> extends EntityRef<Kind> {
    readonly data: Data;
}
export interface PcbFootprintItem extends SelectionItem<"pcb-footprint", Footprint> {
    readonly reference: string;
    readonly value: string;
}

export type PcbTrackItem = SelectionItem<"pcb-track", boardProto.I_LineSegment | boardProto.I_ArcSegment>;
export type PcbPadItem = SelectionItem<"pcb-pad", boardProto.I_Pad> & {
    readonly footprintId: string;
    readonly reference: string;
};
export type PcbViaItem = SelectionItem<"pcb-via", boardProto.I_Via>;
export type PcbSelectionItem = PcbFootprintItem | PcbTrackItem | PcbPadItem | PcbViaItem;
export type PcbSelectionKind = PcbSelectionItem["kind"];

export type RendererSelectionOperation<Item extends EntityRef> =
    | { readonly mode: "replace" | "add"; readonly items: readonly Item[] }
    | { readonly mode: "remove"; readonly items: readonly EntityRef<Item["kind"]>[] };
export interface RendererSelection<Item extends EntityRef> {
    applySelection(items: readonly EntityRef<Item["kind"]>[]): void;
    readItem(ref: EntityRef<Item["kind"]>): Item | undefined;
    listItems(): readonly Item[];
    setBoxSelectionKinds(kinds: readonly Item["kind"][]): void;
}
export interface PcbRenderOptions extends RenderOptions {
    selection?: {
        onCommit(operation: RendererSelectionOperation<PcbSelectionItem>): void;
    };
}
export type ProjectZipSource = string | URL | Blob | ArrayBuffer | Uint8Array | Response;
export interface ProjectZipFile { filename: string; content: string; }
export interface LoadedProjectZip { files: ProjectZipFile[]; rootSchematic: string; }
export interface RenderProjectOptions extends RenderOptions { kind?: "auto" | "schematic" | "pcb"; }
export declare function renderSymbol(symbol: Symbol, options?: RenderOptions): Promise<RenderResult>;
export declare function renderFootprint(footprint: Footprint, options?: RenderOptions): Promise<RenderResult>;
export declare function renderSchematic(schematic: Schematic, options?: RenderOptions): Promise<RenderResult>;
export declare function renderPcb(pcb: Pcb, options?: PcbRenderOptions): Promise<PcbRenderResult>;
export declare function loadProjectZip(source: ProjectZipSource): Promise<LoadedProjectZip>;
export declare function renderProjectFromZip(source: ProjectZipSource, options?: RenderProjectOptions): Promise<RenderResult>;
export type RendererRequest = { id: string; type: "symbol" | "footprint" | "schematic" | "pcb"; model: unknown };
export type RendererResponse = { id: string; ok: true; result: unknown } | { id: string; ok: false; error: string };
export declare function createRendererWorker(url?: URL): Worker;
export declare function createRendererClient(worker: Worker): { render(request: RendererRequest): Promise<RendererResponse>; dispose(): void };
