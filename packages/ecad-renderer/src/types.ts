import type { CrossProbeMediator } from "./cross-probe/mediator";
import type { boardProto, schematicProto } from "@huaqiu/kicad-sexpr-parser";

/** Existing parser POD types; no renderer-specific model is introduced. */
export type Pcb = boardProto.I_KicadPCB;
export type Footprint = boardProto.I_Footprint;
export type Schematic = schematicProto.I_KicadSch;
export type Symbol = schematicProto.I_LibSymbol;

/** A PCB coordinate in millimeters. */
export interface RoutingPoint {
    readonly x: number;
    readonly y: number;
}

/** Routing preview geometry; coordinates and physical dimensions use millimeters. */
export interface RoutingSnapshot {
    readonly traces: readonly {
        /** Copper layer name used by the PCB Viewer. */
        readonly layer: string;
        /** Track width in millimeters. */
        readonly width: number;
        /** Ordered points along the trace, in PCB coordinates. */
        readonly points: readonly RoutingPoint[];
    }[];
    readonly vias: readonly {
        /** Copper layers connected by the via. */
        readonly layers: readonly string[];
        /** Via diameter in millimeters. */
        readonly diameter: number;
        /** Via center in PCB coordinates. */
        readonly position: RoutingPoint;
    }[];
}

/** Camera and layer state for preserving a PCB view. */
export interface PcbViewState {
    /** Camera center in PCB coordinates (millimeters). */
    readonly center: RoutingPoint;
    /** Camera zoom factor. */
    readonly zoom: number;
    /** Camera rotation in radians. */
    readonly rotation: number;
    /** Layer visibility, keyed by Viewer layer name. */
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


export interface SchematicPin {
    readonly number: string;
    readonly name?: string;
    readonly electricalType?: string;
}

export interface SchematicSymbolData {
    readonly value?: string;
    readonly libraryId?: string;
    readonly footprint?: string;
    readonly pins: readonly SchematicPin[];
}

export interface SchematicPreviewSymbolItem extends SelectionItem<"schematic-symbol", SchematicSymbolData> {
    readonly reference: string;
}

export interface SchematicRenderOptions extends RenderOptions {
    /** Root drawing and instance navigation for a retained hierarchy. */
    readonly rootFilePath?: string;
    readonly revealSheet?: (sheetPath: string) => boolean;
    /** Distinct selected footprints per matching sheet instance, keyed by its full path. */
    onCrossProbeSheets?: (counts: ReadonlyMap<string, number>) => void;
    /** Opt in to PCB-driven navigation. Open this instance if it differs from the current sheet. */
    onCrossProbeFocus?: (sheetPath: string) => void;
    crossProbe?: CrossProbeMediator;
    selection?: {
        /** Let the preview host own selection when available, while still observing raw commits. */
        delegateToHost?: boolean;
        onCommit(operation: RendererSelectionOperation<SchematicSelectionItem>): void;
    };
    /** KiCad hierarchy path for the currently rendered sheet instance. */
    sheetPath?: string;
}

export interface SchematicRenderResult<TViewer = unknown> extends RenderResult<TViewer> {
    selection?: RendererSelection<SchematicSelectionItem>;
}

export type PcbTrackItem = SelectionItem<"pcb-track", boardProto.I_LineSegment | boardProto.I_ArcSegment> & {
    readonly netName?: string;
};
export type PcbPadItem = SelectionItem<"pcb-pad", boardProto.I_Pad> & {
    readonly footprintId: string;
    readonly reference: string;
};
export type PcbViaItem = SelectionItem<"pcb-via", boardProto.I_Via> & {
    readonly netName?: string;
};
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
    /** Reapply an existing selection and reveal it without another user commit. */
    restoreSelection?(items: readonly EntityRef<Item["kind"]>[]): void;
    applySelection(items: readonly EntityRef<Item["kind"]>[]): void;
    readItem(ref: EntityRef<Item["kind"]>): Item | undefined;
    listItems(): readonly Item[];
    /** Restrict pointer-click selection to the supplied item kinds. */
    setClickSelectionKinds?(kinds: readonly Item["kind"][]): void;
    /** Restrict selection kinds. Also controls clicks until a separate click filter is set. */
    setBoxSelectionKinds(kinds: readonly Item["kind"][]): void;
}
export type ViewerSelectionSource = Readonly<{
    kind: "pcb" | "schematic" | "3d";
    filePath?: string;
    sheetPath?: string;
}>;

export interface ViewerSelectionHandlers<Item extends EntityRef> {
    onCommit(operation: RendererSelectionOperation<Item>): void;
    onDragStart?(): void;
    onMount(controller: RendererSelection<Item>): void;
}

export interface ViewerSelectionRequest<Item extends EntityRef> {
    /** Root drawing and instance navigation for a retained hierarchy. */
    readonly rootFilePath?: string;
    readonly revealSheet?: (sheetPath: string) => boolean;
    readonly instanceId: object;
    readonly source: ViewerSelectionSource;
    readonly canvas: HTMLCanvasElement;
    readonly signal: AbortSignal;
    connect(handlers: ViewerSelectionHandlers<Item>): void;
}

/** Canvas colour scheme; use `"dark"` to follow a dark host theme. */
export type EcadThemeMode = "light" | "dark";

export interface RenderOptions {
    /** Canvas to render into. A canvas is created when omitted. */
    canvas?: HTMLCanvasElement;
    /** Attach a generated canvas to this element so it receives layout dimensions. */
    container?: HTMLElement;
    interactive?: boolean;
    /** Absolute source path, when supplied by the document host. */
    filePath?: string;
    /** Canvas colour scheme. Defaults to `"light"` (KiCad Default look). */
    theme?: EcadThemeMode;
}

export interface PcbRenderOptions extends RenderOptions {
    crossProbe?: CrossProbeMediator;
    /** Stop fitting the entire board once the paired schematic has positioned it. */
    onCrossProbeFocus?: () => void;
    selection?: Omit<ViewerSelectionHandlers<PcbSelectionItem>, "onMount">;
}


export interface RenderResult<TViewer = unknown> {
    canvas: HTMLCanvasElement;
    viewer: TViewer;
    dispose(): void;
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
