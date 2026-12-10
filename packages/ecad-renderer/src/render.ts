import { KicadPCB } from "../../ecad-viewer-app/src/kicad/board";
import { KicadSch } from "../../ecad-viewer-app/src/kicad/schematic";
import { NewStrokeGlyph } from "../../ecad-viewer-app/src/kicad/text/newstroke-glyphs";
import themes from "../../ecad-viewer-app/src/kicanvas/themes";
import { RoutingBoardViewer } from "./routing-preview";
import { SchematicViewer } from "../../ecad-viewer-app/src/viewers/schematic/viewer";
import { SchematicSelectionViewer } from "./schematic-selection";
import { glyph_data } from "../../ecad-viewer-app/src/glyph";
import type { boardProto, schematicProto } from "@huaqiu/kicad-sexpr-parser";
import type {
    PcbRenderOptions,
    PcbRenderResult,
    RenderOptions,
    RenderResult,
    SchematicRenderOptions,
    SchematicRenderResult,
} from "./types";

/**
 * The standalone renderer always bundles the full NewStroke glyph table
 * (including CJK ideographs) so it has no runtime font dependency. The full
 * ecad-viewer-app defers this to Project.import_cjk_glyphs(); the renderer
 * does it eagerly at module load, before StrokeFont.default() creates its
 * singleton and caches the first 256 glyphs.
 */
// FIXME: This increases each bundle size by 2 MB.
NewStrokeGlyph.glyph_data = glyph_data;

/**
 * Canvases the renderer has already wired for context-menu suppression —
 * idempotent across repeated renders into the same canvas.
 */
const contextMenuWired = new WeakSet<HTMLCanvasElement>();

/**
 * Suppress the browser's default context menu on the renderer's canvas.
 *
 * Interactive viewers pan with right-drag, so the OS/browser context menu
 * would interrupt interaction. The renderer opts the canvas out by default —
 * hosts no longer need to add their own `document`/`canvas` contextmenu
 * handler. The listener only calls `preventDefault()` (it does not stop
 * propagation), so a host can still attach its own `contextmenu` listener to
 * show a custom menu if it wants one.
 */
function suppressDefaultContextMenu(canvas: HTMLCanvasElement) {
    if (contextMenuWired.has(canvas)) return;
    contextMenuWired.add(canvas);
    canvas.addEventListener("contextmenu", (e) => {
        if (e.target === canvas) e.preventDefault();
    });
}

/**
 * Resolve the canvas the renderer will paint into.
 *
 * The host controls the canvas's CSS size (via stylesheet or inline style);
 * the renderer controls the backing resolution (canvas.width/height) and
 * keeps it in sync with CSS dimensions × DPR via the renderer's
 * update_canvas_size() on every clear_canvas() call. The viewer's Viewport
 * additionally observes CSS size changes via ResizeObserver to update the
 * camera viewport_size and trigger a redraw.
 */
function target(options: RenderOptions) {
    const canvas = options.canvas ?? document.createElement("canvas");
    if (!canvas.parentElement)
        (options.container ?? document.body).append(canvas);
    suppressDefaultContextMenu(canvas);
    return canvas;
}

async function mount<
    T extends {
        setup(): Promise<void>;
        load(value: never): Promise<void>;
        dispose(): void;
        loaded: PromiseLike<boolean>;
        show_drawing_sheet: boolean;
    },
>(
    viewer: T,
    document: never,
    canvas: HTMLCanvasElement,
): Promise<RenderResult<T>> {
    // Public renderer calls are for the supplied POD only. The worksheet is an
    // application/document concern and would distort standalone asset fitting.
    viewer.show_drawing_sheet = false;
    await viewer.setup();
    await viewer.load(document);
    // DocumentViewer finishes painting and calls zoom_fit_top_item on its next
    // layout turn. A direct renderer API must not resolve before that fit.
    await viewer.loaded;
    return { canvas, viewer, dispose: () => viewer.dispose() };
}

export async function renderSchematic(
    schematic: schematicProto.I_KicadSch,
    options: SchematicRenderOptions = {},
): Promise<SchematicRenderResult<SchematicViewer>> {
    const canvas = target(options);
    const document = new KicadSch("schematic.kicad_sch", schematic);
    // Selection needs the viewer's pointer handling, so it implies interaction.
    const interactive = options.interactive ?? Boolean(options.selection);
    const selectable = options.selection
        ? new SchematicSelectionViewer(canvas, interactive, themes.default.schematic)
        : undefined;
    const rendered = await mount(
        selectable ?? new SchematicViewer(canvas, interactive, themes.default.schematic),
        document as never,
        canvas,
    );
    // The painter fills each layer's item bounding boxes while loading, so the
    // selection must be attached after the first paint.
    const selection = selectable && options.selection
        ? selectable.enableSelection(document, schematic, options.selection)
        : undefined;
    return { ...rendered, selection };
}

export async function renderPcb(
    pcb: boardProto.I_KicadPCB,
    options: PcbRenderOptions = {},
): Promise<PcbRenderResult<RoutingBoardViewer>> {
    const canvas = target(options);
    // Footprint construction consumes Reference and Value from the renderer's property bag.
    const renderModel = options.selection ? {
        ...pcb,
        footprints: pcb.footprints?.map((footprint) => ({
            ...footprint,
            properties: { ...footprint.properties },
        })),
    } : pcb;
    const document = new KicadPCB("board.kicad_pcb", renderModel);
    const viewer = new RoutingBoardViewer(
        canvas,
        options.interactive ?? Boolean(options.selection),
        themes.default.board,
        pcb.vias,
    );
    const rendered = await mount(viewer, document as never, canvas);
    const selection = options.selection && viewer.enableSelection(document, pcb, options.selection);
    return { ...rendered, routing: viewer, selection };
}
