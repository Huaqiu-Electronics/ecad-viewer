import type { boardProto, schematicProto } from "@huaqiu/kicad-sexpr-parser";

/** Existing parser POD types; no renderer-specific model is introduced. */
export type Pcb = boardProto.I_KicadPCB;
export type Footprint = boardProto.I_Footprint;
export type Schematic = schematicProto.I_KicadSch;
export type Symbol = schematicProto.I_LibSymbol;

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

/** A placed symbol: the schematic counterpart of a PCB footprint. */
export interface SchematicSymbolItem extends SelectionItem<"sch-symbol", schematicProto.I_SchematicSymbol> {
    readonly reference: string;
    readonly value: string;
}
export type SchematicWireItem = SelectionItem<"sch-wire", schematicProto.I_Wire>;
export type SchematicBusItem = SelectionItem<"sch-bus", schematicProto.I_Bus>;
export type SchematicLabelItem = SelectionItem<
    "sch-label",
    schematicProto.I_NetLabel | schematicProto.I_GlobalLabel | schematicProto.I_HierarchicalLabel
> & {
    readonly text: string;
};
export type SchematicJunctionItem = SelectionItem<"sch-junction", schematicProto.I_Junction>;
export type SchematicNoConnectItem = SelectionItem<"sch-no-connect", schematicProto.I_NoConnect>;
export interface SchematicSheetItem extends SelectionItem<"sch-sheet", schematicProto.I_SchematicSheet> {
    readonly name: string;
    readonly sheetFile?: string;
}
export type SchematicSelectionItem =
    | SchematicSymbolItem
    | SchematicWireItem
    | SchematicBusItem
    | SchematicLabelItem
    | SchematicJunctionItem
    | SchematicNoConnectItem
    | SchematicSheetItem;
export type SchematicSelectionKind = SchematicSelectionItem["kind"];

export type RendererSelectionOperation<Item extends EntityRef> =
    | { readonly mode: "replace" | "add"; readonly items: readonly Item[] }
    | { readonly mode: "remove"; readonly items: readonly EntityRef<Item["kind"]>[] };

export interface RendererSelection<Item extends EntityRef> {
    applySelection(items: readonly EntityRef<Item["kind"]>[]): void;
    readItem(ref: EntityRef<Item["kind"]>): Item | undefined;
    listItems(): readonly Item[];
    setBoxSelectionKinds(kinds: readonly Item["kind"][]): void;
}

export interface RenderOptions {
    /** Canvas to render into. A canvas is created when omitted. */
    canvas?: HTMLCanvasElement;
    /** Attach a generated canvas to this element so it receives layout dimensions. */
    container?: HTMLElement;
    interactive?: boolean;
}

export interface PcbRenderOptions extends RenderOptions {
    selection?: {
        onCommit(operation: RendererSelectionOperation<PcbSelectionItem>): void;
    };
}

export interface SchematicRenderOptions extends RenderOptions {
    selection?: {
        onCommit(operation: RendererSelectionOperation<SchematicSelectionItem>): void;
    };
}

export interface RenderResult<TViewer = unknown> {
    canvas: HTMLCanvasElement;
    viewer: TViewer;
    dispose(): void;
}

export interface SchematicRenderResult<TViewer = unknown> extends RenderResult<TViewer> {
    selection?: RendererSelection<SchematicSelectionItem>;
}

/**
 * Anything that resolves to a KiCad project ZIP (a URL, a fetched Response, or
 * raw bytes). `renderProjectFromZip` / `loadProjectZip` accept all of these.
 */
export type ProjectZipSource =
    | string
    | URL
    | Blob
    | ArrayBuffer
    | Uint8Array
    | Response;

/** A single KiCad text file extracted from a project ZIP. */
export interface ProjectZipFile {
    /** Basename, e.g. `my-board.kicad_sch`. */
    filename: string;
    /** Raw S-expression text. */
    content: string;
}

/** Result of unpacking a project ZIP into its KiCad sources. */
export interface LoadedProjectZip {
    /** Every `.kicad_sch` / `.kicad_pcb` file in the ZIP, by basename. */
    files: ProjectZipFile[];
    /**
     * The root schematic filename — derived the same way the ECAD viewer app
     * does it: the sheet named after the `.kicad_pro` project file, falling
     * back to the first sheet. Empty when the ZIP has no schematic.
     */
    rootSchematic: string;
}

export interface RenderProjectOptions extends RenderOptions {
    /**
     * Which document to render when the project ZIP contains more than one
     * kind. Defaults to `"auto"`: the root schematic first, then the first
     * PCB if there is no schematic.
     */
    kind?: "auto" | "schematic" | "pcb";
}
