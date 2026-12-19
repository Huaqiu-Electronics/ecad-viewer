# @huaqiu/ecad-renderer

Browser rendering entrypoints for the PODs emitted by
`@huaqiu/kicad-sexpr-parser`. This package bundles the ECAD Viewer canvas,
WebGL, viewport, symbol, footprint, schematic, PCB, and stroke/CJK glyph
implementations. It does not parse KiCad files and does not define another
model layer.

```ts
import { renderSymbol, renderFootprint, renderSchematic, renderPcb } from "@huaqiu/ecad-renderer";

const result = await renderSymbol(symbolPod, { width: 320, height: 240 });
document.body.append(result.canvas);
```

All APIs accept the corresponding `boardProto` or `schematicProto` POD from
the parser package. Supplying `canvas` renders into an existing canvas;
otherwise a canvas is created. The generated CJK stroke glyph table is bundled
in JavaScript, so rendering has no font CDN or network dependency.
Standalone renders intentionally omit the KiCad drawing sheet and zoom-fit the
supplied symbol, footprint, schematic, or PCB geometry.

## Whole-project ZIP rendering

`renderProjectFromZip` renders a whole KiCad project from its ZIP — by URL,
`Response`, `Blob`, or raw bytes — without the host having to unpack it:

```ts
import { renderProjectFromZip } from "@huaqiu/ecad-renderer";

const result = await renderProjectFromZip("https://example.com/design.zip", {
    container: document.getElementById("stage"),
});
// result.canvas is already in the stage; result.viewer is the SchematicViewer.
```

It unpacks the ZIP the same way the ECAD Viewer app does (jszip) and renders the
**root schematic** — the sheet named after the `.kicad_pro` project file (e.g.
`AAA.kicad_pro` → `AAA.kicad_sch`), falling back to the first schematic, then to
the first `.kicad_pcb` when the project has no schematic. Pass `kind: "schematic"`
or `kind: "pcb"` to force a document kind.

`loadProjectZip(source)` is the DOM-free, environment-agnostic lower level —
it returns the unpacked `.kicad_sch` / `.kicad_pcb` sources and the detected
root schematic without touching a canvas, so it also runs in Node:

```ts
import { loadProjectZip } from "@huaqiu/ecad-renderer/project";

const { files, rootSchematic } = await loadProjectZip(zipUrl);
```

The current ECAD Viewer renderer is canvas/WebGL based. `createRendererWorker`
exports the stable request/response protocol and worker asset, while direct
render methods remain the compatible browser path until the upstream renderer
supports an `OffscreenCanvas` target.

## Selection

`renderSchematic` and `renderPcb` both take an optional `selection` callback that
turns on click and drag-box selection over the rendered document:

```ts
const result = await renderSchematic(schematicPod, {
    container: stage,
    selection: {
        onCommit(operation) {
            // { mode: "replace" | "add" | "remove", items: [{ kind, id }, ...] }
        },
    },
});

// The returned handle drives the same selection from code.
result.selection.applySelection([{ kind: "sch-symbol", id: "a1b2..." }]);
result.selection.setBoxSelectionKinds(["sch-symbol"]);
```

Schematic items are `sch-symbol`, `sch-wire`, `sch-bus`, `sch-label`,
`sch-junction`, `sch-no-connect`, and `sch-sheet`; each carries the parser POD as
`data` plus the fields a tooltip or inspector needs (`reference`/`value`,
`text`, `name`/`sheetFile`). Clicking picks the most specific item under the
pointer; dragging left-to-right keeps fully enclosed items, right-to-left takes
everything the box touches, shift adds, shift+ctrl (or shift+cmd) removes, and
Escape cancels a drag. Items on hidden schematic layers are not selectable.

Passing `selection` implies `interactive: true`, and the multi-item selection
replaces the viewer's built-in single-item click highlight while it is attached.

## Mini integration example

`npm run example:mini` builds `examples/mini-integration/build`. Serve that
directory with any static-file server and open `index.html`. It parses and
renders the checked-in `LMV761MAX_NOPB.kicad_sym` and
`LMV761MAX_NOPB.kicad_mod` fixtures directly into canvases.

## Viewer components

### Complete viewer

Use `EcadViewer` when a scene needs a complete viewer rather than individual UI
primitives. It owns the canvas, scoped styles, layer/property drawer, selection
and related-object wiring, network filtering and picking lifecycle:

```tsx
import { EcadViewer } from "@huaqiu/ecad-renderer";

// pcb is the parser's PCB POD. No separate panel or event wiring is required.
<EcadViewer kind="pcb" data={pcb} filePath="/project/main.kicad_pcb" />
```

The container must have measurable dimensions. `kind` is `pcb` or `schematic`;
`data` is the parsed document, and `filePath` is optional source identity.
Schematic projects can also supply resolved `hierarchy` nodes and a `schematics`
map of paths to parsed documents for navigation. `loading` and `error` display
the scene's read status. `crossProbe` is an optional review-scoped mediator.
File loading, parsing, project discovery and the layout around the complete
viewer remain consumer responsibilities. Selection and layer visibility are
independent in each instance. The lower-level components remain available for
existing consumers, but normal preview scenes should use `EcadViewer`.

### Individual components

`@huaqiu/ecad-renderer` provides the complete viewer and reusable
composable components from the same root entrypoint. React 18.3 or 19 is a peer dependency.

```tsx
import { useState } from "react";
import {
    KicadCanvas, PcbLeftPanel, PropertiesPanel,
    ECAD_SCOPE_CLASS, ecadStyles,
    type BoardViewerLike,
} from "@huaqiu/ecad-renderer";

function BoardPreview({ board }) {
    const [viewer, setViewer] = useState<BoardViewerLike | null>(null);
    const [selected, setSelected] = useState<unknown>(null);
    return <div className={ECAD_SCOPE_CLASS}>
        <style>{ecadStyles}</style>
        <div className="ecad-root-canvas">
            <KicadCanvas kind="pcb" data={board}
                onReady={value => setViewer(value as BoardViewerLike | null)}
                onSelect={setSelected} />
        </div>
        <aside className="ecad-drawer">
            <PcbLeftPanel viewer={viewer} nets={board.nets ?? []} />
            <PropertiesPanel selectedItem={selected} viewer={viewer} />
        </aside>
    </div>;
}
```

Give the scene a measurable width and height. `KicadCanvas` waits for layout,
handles selection and sheet navigation callbacks, disposes late results and
releases its viewer on unmount. `HierarchyTree` accepts resolved `HierarchyNode`
objects and reports navigation through `onSelect`; it never reads files.
`PcbLeftPanel` exposes layer/object visibility and net filtering, and
`PropertiesPanel` accepts the selected runtime item and an optional
`onSelectRelated` callback. Include the scoped `ecadStyles` once per scene;
existing host CSS variables may override the supplied fallbacks. Labels follow
the document's `lang` attribute (Chinese by default, English for `en*`).

Consumers own file access, parsing, project discovery, page layout and business
actions. Viewer instances retain independent selection and layer state; the UI
does not introduce cross-tab synchronization. The existing review-scoped
`crossProbe` mediator remains opt-in.

Build from this monorepo with `npm install`, then
`npm run build --workspace=@huaqiu/kicad-sexpr-parser` and
`npm run build --workspace=@huaqiu/ecad-renderer`. Run renderer regressions with
`npm test --workspace=@huaqiu/ecad-renderer`.
