import type { Pcb } from "../types";
import { createProbeIndex, footprintCounts, toPcb, toSchematic, type CrossProbeProject, type ProbeIndex } from "./matching";

interface ProbeControl {
    // Selections restored by the host also request focus. Ordinary host edits only refresh highlights.
    onSelectionApplied?: (shouldFocus: boolean) => void;
    onSelectionDisposed?: () => void;
    selectedComponentIds(): string[];
    clearLocalSelection(): void;
    setHighlight(ids: readonly string[]): void;
    readonly focusFootprintId?: string;
    focusHighlight(focusSymbolId?: string): boolean | "waiting";
    cancelGesture(): void;
}

type Drawing = { kind: "pcb"; board: Pcb; onFocus?: () => void } | {
    kind: "schematic";
    sheetPath: string;
    onSheets?: (counts: ReadonlyMap<string, number>) => void;
    onFocus?: (sheetPath: string) => void;
};
type Binding = { control?: ProbeControl; canvas?: HTMLCanvasElement } & Drawing;
type PcbBinding = Extract<Binding, { kind: "pcb" }>;
type SchematicBinding = Extract<Binding, { kind: "schematic" }>;
type PendingFocus =
    | { kind: "selection"; footprintId?: string }
    | { kind: "sheet"; path: string; footprintId?: string };

/** One instance belongs to one review tab and one pair of files. */
export class CrossProbeMediator {
    #pcb?: PcbBinding;
    #schematic?: SchematicBinding;
    #source?: Binding;
    #index?: ProbeIndex;
    #disposed = false;
    // Keep only the latest request while the target mounts, changes sheets or waits for layout.
    #pending?: PendingFocus;
    #resize?: ResizeObserver;

    constructor(private readonly project: CrossProbeProject) {}

    // Reserve before async mount. A late completion cannot replace a newer canvas.
    begin(drawing: Drawing) {
        if (this.#disposed) {
            return;
        }
        const binding: Binding = { ...drawing };
        if (binding.kind === "pcb") {
            this.#detach(this.#pcb);
            this.#pcb = binding;
        } else {
            this.#detach(this.#schematic);
            this.#schematic = binding;
        }
        return {
            attach: (control: ProbeControl, canvas: HTMLCanvasElement) => {
                if (binding !== this.#pcb && binding !== this.#schematic) {
                    return;
                }
                binding.control = control;
                binding.canvas = canvas;
                control.onSelectionApplied = shouldFocus => this.#accept(binding, shouldFocus);
                control.onSelectionDisposed = () => this.#detach(binding);
                this.#projectSelection();
            },
            detach: () => this.#detach(binding),
        };
    }

    #accept(binding: Binding, shouldFocus: boolean) {
        this.#cancelFocus();
        if (this.#source !== binding) {
            this.#source?.control?.clearLocalSelection();
            binding.control?.setHighlight([]);
            this.#source = binding;
        }
        if (shouldFocus) {
            this.#pending = { kind: "selection", footprintId: binding.control?.focusFootprintId };
        }
        this.#projectSelection();
    }

    #cancelFocus() {
        this.#pending = undefined;
        this.#resize?.disconnect();
        this.#resize = undefined;
    }

    #focusTarget(target: Binding, focusSymbolId?: string) {
        if (!this.#pending || !target.control) {
            return;
        }
        try {
            const result = target.control.focusHighlight(focusSymbolId);
            if (result === "waiting" && target.canvas && typeof ResizeObserver !== "undefined") {
                const request = this.#pending;
                this.#resize ??= new ResizeObserver(() => {
                    if (this.#pending === request && (target === this.#pcb || target === this.#schematic)) {
                        this.#focusTarget(target, focusSymbolId);
                    }
                });
                this.#resize.observe(target.canvas);
                return;
            }
            this.#cancelFocus();
            if (result === true) {
                if (target.kind === "pcb") {
                    target.onFocus?.();
                } else {
                    target.onFocus?.(target.sheetPath);
                }
            }
        } catch (error) {
            this.#cancelFocus();
            console.warn("Could not position cross-probe target", error);
        }
    }

    #projectSelection() {
        const pcb = this.#pcb;
        const sch = this.#schematic;
        if (!this.#source || !pcb?.control || !sch?.control) {
            return;
        }
        const fromBoard = this.#source === pcb;
        const target = fromBoard ? sch.control : pcb.control;
        const ids = this.#source.control?.selectedComponentIds() ?? [];
        if (!fromBoard || !ids.length) {
            sch.onSheets?.(new Map());
        }
        if (!ids.length) {
            this.#cancelFocus();
            target.setHighlight([]);
            return;
        }
        try {
            this.#index ??= createProbeIndex(this.project, pcb.board);
            if (fromBoard) {
                this.#syncToSchematic(sch, this.#index, ids);
            } else {
                this.#syncToPcb(pcb, this.#index, sch.sheetPath, ids);
            }
        } catch (error) {
            this.#cancelFocus();
            sch.onSheets?.(new Map());
            target.setHighlight([]);
            console.warn("Could not match ECAD components", error);
        }
    }

    #syncToPcb(pcb: PcbBinding, index: ProbeIndex, sheetPath: string, symbolIds: readonly string[]) {
        const matched = toPcb(index, sheetPath, symbolIds);
        pcb.control?.setHighlight(matched);
        if (matched.length) {
            this.#focusTarget(pcb);
        } else {
            this.#cancelFocus();
        }
    }

    #syncToSchematic(sch: SchematicBinding, index: ProbeIndex, footprintIds: readonly string[]) {
        sch.onSheets?.(footprintCounts(index, footprintIds));
        const current = toSchematic(index, sch.sheetPath, footprintIds);
        sch.control?.setHighlight(current);

        const pending = this.#pending;
        if (!pending) {
            return;
        }
        // A page change can mount intervening sheets. Only the requested instance may consume the focus.
        if (pending.kind === "sheet" && pending.path !== sch.sheetPath) {
            return;
        }

        const focus = pending.footprintId;
        const clicked = focus && footprintIds.includes(focus) ? [focus] : undefined;
        const symbols = clicked ? toSchematic(index, sch.sheetPath, clicked) : current;
        if (pending.kind === "selection" && sch.onFocus && !symbols.length) {
            const next = this.project.sheets.find(sheet =>
                toSchematic(index, sheet.sheetPath, clicked ?? footprintIds).length > 0);
            if (next) {
                this.#pending = { kind: "sheet", path: next.sheetPath, footprintId: focus };
                sch.onFocus(next.sheetPath);
                return;
            }
        }
        if (current.length) {
            this.#focusTarget(sch, clicked && symbols.length === 1 ? symbols[0] : undefined);
        } else {
            this.#cancelFocus();
        }
    }

    #detach(binding?: Binding) {
        if (!binding || (binding !== this.#pcb && binding !== this.#schematic)) {
            return;
        }
        if (binding === this.#source) {
            this.clear();
        }
        this.#resize?.disconnect();
        this.#resize = undefined;
        if (binding.kind === "schematic" && binding !== this.#source) {
            binding.onSheets?.(new Map());
        }
        if (binding.control) {
            binding.control.onSelectionApplied = undefined;
            binding.control.onSelectionDisposed = undefined;
            binding.control.setHighlight([]);
        }
        if (binding === this.#pcb) {
            this.#pcb = undefined;
            this.#index = undefined;
        } else {
            this.#schematic = undefined;
        }
    }

    clear() {
        this.#schematic?.onSheets?.(new Map());
        this.#source = undefined;
        this.#cancelFocus();
        for (const binding of [this.#pcb, this.#schematic]) {
            binding?.control?.cancelGesture();
            binding?.control?.clearLocalSelection();
            binding?.control?.setHighlight([]);
        }
    }

    dispose() {
        this.#disposed = true;
        this.clear();
        this.#detach(this.#pcb);
        this.#detach(this.#schematic);
    }
}

export function createCrossProbeMediator(project: CrossProbeProject): CrossProbeMediator {
    return new CrossProbeMediator(project);
}
