export { renderSymbol } from "./symbol";
export { renderFootprint } from "./footprint";
export { renderSchematic, renderPcb } from "./render";
export { loadProjectZip } from "./project";
export { renderProjectFromZip } from "./project-render";
export { createRendererClient, createRendererWorker } from "./worker";
export {
    createCrossProbeMediator,
    type CrossProbeMediator,
} from "./cross-probe/mediator";
export type {
    CrossProbeProject,
    CrossProbeSheet,
} from "./cross-probe/matching";

export type {
    EcadThemeMode,
    EntityRef,
    Footprint,
    Pcb,
    PcbFootprintItem,
    PcbPadItem,
    PcbSelectionItem,
    PcbSelectionKind,
    PcbTrackItem,
    PcbViaItem,
    PcbRenderOptions,
    PcbRenderResult,
    PcbRoutingPreview,
    PcbViewState,
    RoutingPoint,
    RoutingSnapshot,
    RenderOptions,
    RenderResult,
    RendererSelection,
    RendererSelectionOperation,
    SelectionItem,
    ViewerSelectionHandlers,
    ViewerSelectionRequest,
    ViewerSelectionSource,
    Schematic,
    SchematicBusItem,
    SchematicJunctionItem,
    SchematicLabelItem,
    SchematicNoConnectItem,
    SchematicPin,
    SchematicPreviewSymbolItem,
    SchematicRenderOptions,
    SchematicRenderResult,
    SchematicSelectionItem,
    SchematicSelectionKind,
    SchematicSheetItem,
    SchematicSymbolData,
    SchematicSymbolItem,
    SchematicWireItem,
    Symbol,
    ProjectZipSource,
    ProjectZipFile,
    LoadedProjectZip,
    RenderProjectOptions,
} from "./types";

export {
    KicadCanvas,
    type KicadCanvasProps,
    type EcadCanvasKind,
} from "./viewer/KicadCanvas";
export {
    PcbLeftPanel,
    type PcbLeftPanelProps,
    type BoardViewerLike,
    type ViewerLayerLike,
    type LayerSetLike,
} from "./viewer/PcbLeftPanel";
export {
    PropertiesPanel,
    describePcbItem,
    type PropertiesPanelProps,
} from "./viewer/PropertiesPanel";
export { HierarchyTree, type HierarchyTreeProps } from "./viewer/HierarchyTree";
export {
    applyNetFilter,
    currentNetFilter,
    subscribeNetFilter,
    installNetDblclickGuard,
} from "./viewer/net-filter";
export { installPcbPickingFixes } from "./viewer/pcb-picking-fix";
export { footprintExtent, type Extent } from "./viewer/footprint-extent";
export { prepareSchematic } from "./viewer/schematic-prepare";
export { withSheetInstanceRefs } from "./viewer/sheet-instances";
export { ECAD_SCOPE_CLASS, ecadStyles } from "./viewer/theme";
export type { HierarchyNode } from "./viewer/hierarchy";

export { EcadViewer, type EcadViewerProps } from "./viewer/EcadViewer";
export {
    DrawerResizeHandle,
    useDrawerWidth,
    type DrawerWidth,
    type DrawerResizeHandleProps,
} from "./viewer/drawerWidth";
export { walkSheets, selectableNodes } from "./viewer/hierarchy";
