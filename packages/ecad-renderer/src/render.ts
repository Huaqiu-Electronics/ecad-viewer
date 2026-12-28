import { SchematicSelectionViewer } from "./schematic-selection";
import { schematicPreviewController, toSchematicPreviewOperation } from "./schematic-preview-selection";
import { KicadPCB } from "../../ecad-viewer-app/src/kicad/board";
import { KicadSch } from "../../ecad-viewer-app/src/kicad/schematic";
import { NewStrokeGlyph } from "../../ecad-viewer-app/src/kicad/text/newstroke-glyphs";
import themes from "../../ecad-viewer-app/src/kicanvas/themes";
import { RoutingBoardViewer } from "./routing-preview";
import { SchematicViewer } from "../../ecad-viewer-app/src/viewers/schematic/viewer";
import { glyph_data } from "../../ecad-viewer-app/src/glyph";
import type { boardProto, schematicProto } from "@huaqiu/kicad-sexpr-parser";
import type {
    EcadThemeMode,
    EntityRef,
    PcbRenderOptions,
    PcbRenderResult,
    PcbSelectionItem,
    RenderOptions,
    RenderResult,
    SchematicRenderOptions,
    SchematicRenderResult,
    SchematicPreviewSymbolItem,
    ViewerSelectionSource,
    ViewerSelectionHandlers,
    ViewerSelectionRequest,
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
    if (contextMenuWired.has(canvas)) {
        return;
    }
    contextMenuWired.add(canvas);
    canvas.addEventListener("contextmenu", (e) => {
        if (e.target === canvas) {
            e.preventDefault();
        }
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
    if (!canvas.parentElement) {
        (options.container ?? document.body).append(canvas);
    }
    suppressDefaultContextMenu(canvas);
    return canvas;
}

/** Resolve the canvas theme requested by the host; light remains the default. */
function resolveTheme(mode: EcadThemeMode | undefined) {
    return themes.by_mode(mode ?? "light");
}

async function mount<
    T extends {
        setup(): Promise<void>;
        load(value: never, sheetPath?: string): Promise<void>;
        dispose(): void;
        loaded: PromiseLike<boolean>;
        show_drawing_sheet: boolean;
    },
>(
    viewer: T,
    document: never,
    canvas: HTMLCanvasElement,
    sheetPath?: string,
): Promise<RenderResult<T>> {
    // Public renderer calls are for the supplied POD only. The worksheet is an
    // application/document concern and would distort standalone asset fitting.
    viewer.show_drawing_sheet = false;
    await viewer.setup();
    await viewer.load(document, sheetPath);
    // DocumentViewer finishes painting and calls zoom_fit_top_item on its next
    // layout turn. A direct renderer API must not resolve before that fit.
    await viewer.loaded;
    return { canvas, viewer, dispose: () => viewer.dispose() };
}

export function renderSchematic(
    schematic: schematicProto.I_KicadSch,
    options: SchematicRenderOptions = {},
): Promise<SchematicRenderResult<SchematicViewer>> {
    return renderSchematicDocument(schematic, options, true);
}

export async function renderSchematicDocument(
    schematic: schematicProto.I_KicadSch,
    options: SchematicRenderOptions,
    discoverSelection: boolean,
): Promise<SchematicRenderResult<SchematicViewer>> {
    const canvas = target(options);
    const schematicDocument = new KicadSch("schematic.kicad_sch", schematic);
    const discoverHost = discoverSelection && (!options.selection || options.selection.delegateToHost === true);
    const sheetPath = options.sheetPath ?? (
        discoverHost && schematicDocument.uuid
            ? "/" + schematicDocument.uuid
            : undefined
    );
    const selectionRegistration = discoverHost && options.interactive !== false
        ? requestSelection<SchematicPreviewSymbolItem>(canvas, {
            kind: "schematic",
            ...(options.filePath === undefined ? {} : { filePath: options.filePath }),
            ...(sheetPath === undefined ? {} : { sheetPath }),
        }, options)
        : undefined;
    const probe = options.interactive === false ? undefined : options.crossProbe?.begin({
        kind: "schematic",
        sheetPath: sheetPath ?? "/" + schematicDocument.uuid,
        onSheets: options.onCrossProbeSheets,
        onFocus: options.onCrossProbeFocus,
    });
    const interactive = options.interactive ?? Boolean(options.selection ?? selectionRegistration ?? probe);
    const theme = resolveTheme(options.theme);
    let viewer: SchematicViewer | undefined;
    try {
        const selectable = options.selection || selectionRegistration || probe
            ? new SchematicSelectionViewer(canvas, interactive, theme.schematic)
            : undefined;
        const schematicViewer = selectable ?? new SchematicViewer(canvas, interactive, theme.schematic);
        viewer = schematicViewer;
        const result = await mount(schematicViewer, schematicDocument as never, canvas, sheetPath);
        if (!selectable) {
            return { ...result, selection: undefined };
        }
        if (!selectionRegistration && (options.selection || probe)) {
            const selection = selectable.enableSelection(schematicDocument, schematic, options.selection);
            probe?.attach(selection, canvas);
            return { ...result, selection };
        }
        if (!selectionRegistration) {
            return { ...result, selection: undefined };
        }

        const { handlers, lifetime } = selectionRegistration;
        const selection = selectable.enableSelection(schematicDocument, schematic, {
            onDragStart: handlers.onDragStart,
            onCommit(operation) {
                handlers.onCommit(toSchematicPreviewOperation(operation, schematicDocument, schematicViewer.sheet_path));
                options.selection?.onCommit(operation);
            },
        }, lifetime);
        probe?.attach(selection, canvas);
        selection.onRestoreFocus = () => options.onCrossProbeFocus?.(schematicViewer.sheet_path ?? sheetPath ?? "/" + schematicDocument.uuid);
        handlers.onMount(schematicPreviewController(selection, schematicDocument, () => schematicViewer.sheet_path));
        return { ...result, selection };
    } catch (error) {
        probe?.detach();
        selectionRegistration?.lifetime.abort();
        try {
            viewer?.dispose();
        } catch (disposeError) {
            console.warn("Failed to dispose the ECAD viewer after a render error", disposeError);
        }
        throw error;
    }
}

type SelectionRegistration<Item extends EntityRef> = {
    handlers: ViewerSelectionHandlers<Item>;
    lifetime: AbortController;
};

function requestSelection<Item extends EntityRef>(
    canvas: HTMLCanvasElement,
    source: ViewerSelectionSource,
    hierarchy?: Pick<SchematicRenderOptions, "rootFilePath" | "revealSheet">,
): SelectionRegistration<Item> | undefined {
    const ownerDocument = canvas.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    if (!ownerWindow) {
        return undefined;
    }

    const lifetime = new AbortController();
    let handlers: ViewerSelectionHandlers<Item> | undefined;
    let acceptingConnections = true;
    const detail: ViewerSelectionRequest<Item> = {
        instanceId: {},
        ...(hierarchy?.rootFilePath ? { rootFilePath: hierarchy.rootFilePath } : {}),
        ...(hierarchy?.revealSheet ? { revealSheet: hierarchy.revealSheet } : {}),
        canvas,
        source,
        signal: lifetime.signal,
        connect(candidate) {
            if (acceptingConnections) {
                handlers ??= candidate;
            }
        },
    };
    ownerDocument.dispatchEvent(new ownerWindow.CustomEvent("ecad-viewer:selection-v1", { detail }));
    acceptingConnections = false;
    if (!handlers) {
        lifetime.abort();
        return undefined;
    }

    return { handlers, lifetime };
}

export async function renderBoard(
    pcb: boardProto.I_KicadPCB,
    options: PcbRenderOptions,
    discoverSelection: boolean,
): Promise<PcbRenderResult<RoutingBoardViewer>> {
    const canvas = target(options);
    let selectionRegistration: SelectionRegistration<PcbSelectionItem> | undefined;
    if (discoverSelection && !options.selection && options.interactive !== false) {
        selectionRegistration = requestSelection<PcbSelectionItem>(canvas, {
            kind: "pcb",
            ...(options.filePath === undefined ? {} : { filePath: options.filePath }),
        });
    }
    const probe = options.interactive === false ? undefined : options.crossProbe?.begin({
        kind: "pcb",
        board: pcb,
        onFocus: options.onCrossProbeFocus,
    });
    const selectionHandlers = options.selection ?? selectionRegistration?.handlers;

    const theme = resolveTheme(options.theme);
    let viewer: RoutingBoardViewer | undefined;
    try {
        // Footprint construction removes Reference and Value from the supplied properties.
        const renderModel = {
            ...pcb,
            footprints: pcb.footprints?.map((footprint) => ({
                ...footprint,
                properties: { ...footprint.properties },
            })),
        };
        const boardDocument = new KicadPCB("board.kicad_pcb", renderModel);
        viewer = new RoutingBoardViewer(
            canvas,
            options.interactive ?? Boolean(selectionHandlers ?? probe),
            theme.board,
            pcb.vias,
        );
        const rendered = await mount(viewer, boardDocument as never, canvas);
        const result = { ...rendered, routing: viewer };
        if (!selectionHandlers && !probe) {
            return { ...result, selection: undefined };
        }

        const selection = viewer.enableSelection(
            boardDocument,
            pcb,
            selectionHandlers,
            selectionRegistration?.lifetime,
        );
        probe?.attach(selection, canvas);
        selection.onRestoreFocus = () => options.onCrossProbeFocus?.();
        selectionRegistration?.handlers.onMount(selection);
        return { ...result, selection };
    } catch (error) {
        probe?.detach();
        selectionRegistration?.lifetime.abort();
        try {
            viewer?.dispose();
        } catch (disposeError) {
            console.warn("Failed to dispose the ECAD viewer after a render error", disposeError);
        }
        throw error;
    }
}

export function renderPcb(
    pcb: boardProto.I_KicadPCB,
    options: PcbRenderOptions = {},
): Promise<PcbRenderResult<RoutingBoardViewer>> {
    return renderBoard(pcb, options, true);
}
