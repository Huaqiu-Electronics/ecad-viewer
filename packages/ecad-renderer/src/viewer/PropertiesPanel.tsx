/**
 * Reusable schematic and PCB property inspector.
 * Runtime item adaptation lives beside the renderer that owns those items.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "./i18n";
import { useLocale } from "./use-locale";

export interface PropertiesPanelProps {
    selectedItem: unknown;
    /** 当前层次图的 sheetPath，用于 reference_for() 展开实例位号 */
    sheetPath?: string;
    /** PCB viewer，用于把 net 编号转换为网络名（board.getNetName） */
    viewer?: unknown;
    /**
     * 选中同一块板上的另一个对象（目前用于「跳到所属封装」）。
     *
     * PCB 画布的命中优先级是 焊盘/过孔/走线 > 封装，所以封装内部几乎点不到封装本身，
     * 只能从焊盘的 parent 往上跳一步。
     */
    onSelectRelated?: (item: unknown) => void;
}

export function PropertiesPanel({
    selectedItem,
    sheetPath,
    viewer,
    onSelectRelated,
}: PropertiesPanelProps) {
    useLocale();
    if (!selectedItem) {
        return (
            <div style={panelStyle}>
                <div style={emptyHintStyle}>
                    Select an item on the canvas to inspect its properties
                </div>
            </div>
        );
    }

    const item = selectedItem as Record<string, unknown>;
    const protoName =
        Object.getPrototypeOf(item)?.constructor?.name ?? "unknown";
    // dist 内每个板级对象都带 typeId（Footprint / Pad / LineSegment / Via / Zone / Net），优先用它分发
    const typeId =
        typeof item.typeId === "string" ? (item.typeId as string) : undefined;
    // 原项目把 LineSegment 显示为 Track
    const title = typeId === "LineSegment" ? "Track" : (typeId ?? protoName);

    const body = renderByType(
        item,
        typeId,
        protoName,
        sheetPath,
        netNameGetter(viewer),
    );

    // 焊盘的 parent 就是封装：给一个一步跳到封装的入口
    const parent = item.parent as
        | { typeId?: string; reference?: string }
        | undefined;
    const parentFootprint =
        parent !== undefined && parent !== null && parent.typeId === "Footprint"
            ? parent
            : undefined;

    return (
        <div style={panelStyle}>
            <div
                style={{
                    ...panelTitleStyle,
                    color: panelTone(titleCase(title)),
                    paddingLeft: 12,
                    /* 不额外铺底色、也不加左侧竖条，让面板本来的光晕渐变透上来 */
                    borderBottom: `1px solid ${withAlpha(panelTone(titleCase(title)), 0.28)}`,
                }}>
                {titleCase(title)}
            </div>
            {parentFootprint !== undefined && onSelectRelated !== undefined && (
                <button
                    type="button"
                    onClick={() => onSelectRelated(parentFootprint)}
                    title={t("ecad.thisItemBelongsToThe")}
                    style={parentLinkStyle}>
                    <span style={parentLinkLabelStyle}>
                        {t("ecad.parentFootprint")}
                    </span>
                    <span style={parentLinkValueStyle}>
                        {parentFootprint.reference || t("ecad.unlabeled")}
                    </span>
                    <span aria-hidden>›</span>
                </button>
            )}
            {body}
        </div>
    );
}

// ========== 类型适配辅助 ==========

interface AtLike {
    position?: { x: number; y: number };
    rotation?: number;
}

interface PropLike {
    name: string;
    text: string;
}

interface LibSymbolLike {
    name: string;
    power: boolean;
    description: string; // getter: properties.get("ki_description")?.text
    keywords: string; // getter: properties.get("ki_keywords")?.text
    unit_count: number; // getter
    units_interchangable: boolean; // getter
}

/** PinInstance（原理图符号上的引脚实例） */
interface PinInstanceLike {
    number: string;
    uuid?: string;
    alternate?: string;
    /** getter：找不到对应库引脚时会抛异常，读取时必须兜住 */
    definition?: {
        name?: { text?: string };
        type?: string;
        shape?: string;
        hide?: boolean;
        unit?: number;
    };
    unit?: number;
}

interface SchematicSymbolLike {
    at: AtLike;
    mirror?: "x" | "y";
    unit?: number;
    in_bom: boolean;
    on_board: boolean;
    dnp: boolean;
    lib_name?: string;
    lib_id: string;
    properties: Map<string, PropLike>;
    pins: PinInstanceLike[];
    unit_pins: PinInstanceLike[]; // getter，已按 unit 过滤
    lib_symbol: LibSymbolLike; // getter
    reference_for?: (sheetPath?: string) => string;
}

// ---- PCB 板级对象（来自 ecad-renderer dist 的运行时结构） ----

interface Vec2Like {
    x: number;
    y: number;
}

interface BBoxLike {
    x: number;
    y: number;
    w: number;
    h: number;
}

interface FootprintLike {
    typeId: "Footprint";
    reference?: string;
    value?: string;
    layer: string;
    at: AtLike;
    bbox?: BBoxLike;
    properties?: Record<string, string>;
    pads?: unknown[];
    library_link?: string;
    descr?: string;
    tags?: string;
    attr?: {
        through_hole?: boolean;
        smd?: boolean;
        board_only?: boolean;
        exclude_from_pos_files?: boolean;
        exclude_from_bom?: boolean;
        allow_missing_courtyard?: boolean;
    };
    clearance?: number;
    solder_paste_margin?: number;
    solder_paste_ratio?: number;
    zone_connect?: number | string;
}

interface PadLike {
    typeId: "Pad";
    type?: string;
    shape?: string;
    number?: string;
    bbox?: BBoxLike;
    at?: AtLike;
    parent?: { layer?: string };
    drill?: { diameter?: number };
    net?: { number?: number; name?: string };
    pintype?: string;
    pinfunction?: string;
    layers?: string[];
}

interface LineSegmentLike {
    typeId: "LineSegment";
    start?: Vec2Like;
    end?: Vec2Like;
    width?: number;
    layer?: string;
    net?: number;
    routed_length?: number; // getter
}

interface ViaLike {
    typeId: "Via";
    at?: AtLike;
    size?: number;
    drill?: number;
    layers?: string[];
    net?: number;
    type?: string;
}

interface ZoneLike {
    typeId: "Zone";
    name?: string;
    priority?: number;
    net?: number;
    net_name?: string;
    layer?: string;
    min_thickness?: number;
    connect_pads?: { clearance?: number; type?: string };
    fill?: {
        mode?: string;
        thermal_gap?: number;
        thermal_bridge_width?: number;
    };
}

interface NetInfoLike {
    net?: string;
    routed_length?: number;
    layers?: Iterable<string> | string[];
}

// ========== 渲染入口 ==========

function renderByType(
    item: Record<string, unknown>,
    typeId: string | undefined,
    protoName: string,
    sheetPath: string | undefined,
    netName: (net: unknown) => string,
): ReactNode {
    if (protoName === "SchematicSymbol") {
        return renderSchematicSymbol(
            item as unknown as SchematicSymbolLike,
            sheetPath,
        );
    }

    if (protoName === "PinInstance") {
        return renderPinInstance(item as unknown as PinInstanceLike);
    }

    // 网络高亮信息：{ net, routed_length, layers }，没有 typeId
    if (!typeId && ("routed_length" in item || typeof item.net === "string")) {
        return renderNetInfo(item as NetInfoLike);
    }

    switch (typeId) {
        case "Footprint":
            return renderFootprint(item as unknown as FootprintLike);
        case "Pad":
            return renderPad(item as unknown as PadLike, netName);
        case "LineSegment":
            return renderLineSegment(
                item as unknown as LineSegmentLike,
                netName,
            );
        case "Via":
            return renderVia(item as unknown as ViaLike, netName);
        case "Zone":
            return renderZone(item as unknown as ZoneLike, netName);
        default: {
            const fields: Array<[string, string]> = [];
            for (const [k, v] of Object.entries(item)) {
                if (
                    typeof v === "string" ||
                    typeof v === "number" ||
                    typeof v === "boolean"
                ) {
                    fields.push([k, String(v)]);
                }
            }
            return renderFieldGrid(fields);
        }
    }
}

// ========== 选中候选描述（重叠选择弹窗用） ==========

/** 生成类似原项目 selection-pop-menu 的单行描述 */
export function describePcbItem(item: unknown, viewer?: unknown): string {
    const obj = item as Record<string, unknown>;
    const typeId = typeof obj.typeId === "string" ? obj.typeId : "";
    const netName = netNameGetter(viewer);

    switch (typeId) {
        case "Pad": {
            const pad = obj as unknown as PadLike;
            return `Pad [Net-${pad.net?.name ?? ""}] on ${pad.layers?.[0] ?? ""}`;
        }
        case "Via": {
            const via = obj as unknown as ViaLike;
            return `Via [Net-${netName(via.net)}] on ${via.layers?.[0] ?? ""}`;
        }
        case "LineSegment": {
            const line = obj as unknown as LineSegmentLike;
            return `Track [Net-${netName(line.net)}] on ${line.layer}`;
        }
        case "Zone": {
            const zone = obj as unknown as ZoneLike;
            return `Zone [Net-${netName(zone.net ?? zone.net_name)}] on ${zone.layer}`;
        }
        case "Footprint": {
            const fp = obj as unknown as FootprintLike;
            return `Footprint  ${fp.reference}  on ${fp.layer}`;
        }
        default:
            return typeId || "Unknown";
    }
}

// ========== SchematicSymbol ==========

function renderSchematicSymbol(
    sym: SchematicSymbolLike,
    sheetPath?: string,
): ReactNode {
    const sections: ReactNode[] = [];

    // Basic properties
    {
        const at = sym.at;
        const rows: Array<[string, string]> = [];
        if (at?.position) {
            rows.push(["X", `${at.position.x.toFixed(4)} mm`]);
            rows.push(["Y", `${at.position.y.toFixed(4)} mm`]);
        }
        if (typeof at?.rotation === "number")
            rows.push(["Orientation", `${at.rotation}°`]);
        rows.push(["Mirror", mirrorLabel(sym.mirror)]);
        sections.push(
            <Section key="basic" title="Basic properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    // Instance properties
    {
        const rows: Array<[string, string]> = [];
        rows.push(["Library link", sym.lib_name ?? sym.lib_id ?? ""]);
        if (sym.unit && sym.unit > 0) {
            rows.push([
                "Unit",
                String.fromCharCode("A".charCodeAt(0) + sym.unit - 1),
            ]);
        }
        rows.push(["In BOM", yesNo(sym.in_bom)]);
        rows.push(["On board", yesNo(sym.on_board)]);
        rows.push(["Populate", yesNo(!sym.dnp)]);
        sections.push(
            <Section key="instance" title="Instance properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    // Fields（用户自定义 properties）
    {
        const rows: Array<[string, string]> = [];
        // Reference 特殊处理：用 reference_for(sheetPath) 展开实例位号
        const reference =
            typeof sym.reference_for === "function"
                ? sym.reference_for(sheetPath)
                : undefined;

        if (sym.properties) {
            for (const [name, prop] of sym.properties) {
                if (name === "Reference" && reference !== undefined) {
                    rows.push([name, reference]);
                } else {
                    rows.push([name, prop?.text ?? ""]);
                }
            }
        }
        sections.push(
            <Section key="fields" title="Fields">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    // Symbol properties（来自 lib_symbol getter）
    {
        const lib = sym.lib_symbol;
        if (lib) {
            const rows: Array<[string, string]> = [
                ["Name", lib.name ?? ""],
                ["Description", lib.description ?? ""],
                ["Keywords", lib.keywords ?? ""],
                ["Power", yesNo(lib.power)],
                ["Units", String(lib.unit_count ?? 0)],
            ];
            sections.push(
                <Section key="sym" title="Symbol properties">
                    {renderFieldGrid(rows)}
                </Section>,
            );
        }
    }

    // Pins（用 unit_pins + numeric sort + definition.name.text）
    {
        const rawPins = sym.unit_pins ?? sym.pins ?? [];
        const pins = numericSort(rawPins, (p) => p.number);
        const rows: Array<[string, string]> = pins.map((p) => [
            String(p.number ?? ""),
            p.definition?.name?.text ?? "",
        ]);
        sections.push(
            <Section key="pins" title={`Pins (${pins.length})`}>
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    return <>{sections}</>;
}

// ========== Pin instance ==========

/** KiCad 用 "~" 表示引脚没有名字 */
function pinNameText(pin: PinInstanceLike): string {
    try {
        const text = pin.definition?.name?.text;
        if (text == null || text === "" || text === "~") return "—";
        return text;
    } catch {
        // definition getter 在库符号里查不到该编号时会抛异常
        return "—";
    }
}

function pinElectricalType(pin: PinInstanceLike): string {
    try {
        return pin.definition?.type ?? "";
    } catch {
        return "";
    }
}

function pinUnit(pin: PinInstanceLike): string {
    try {
        const unit = pin.definition?.unit ?? pin.unit;
        return unit == null ? "" : String(unit);
    } catch {
        return "";
    }
}

function renderPinInstance(pin: PinInstanceLike): ReactNode {
    const rows: Array<[string, string]> = [["Number", pin.number ?? ""]];
    rows.push(["Name", pinNameText(pin)]);

    const unit = pinUnit(pin);
    if (unit) rows.push(["Unit", unit]);

    const electricalType = pinElectricalType(pin);
    if (electricalType)
        rows.push(["Electrical type", electricalType.replace(/_/g, " ")]);

    if (pin.alternate) rows.push(["Alternate", pin.alternate]);
    if (pin.uuid) rows.push(["Uuid", pin.uuid]);

    return <Section title="Pin instance">{renderFieldGrid(rows)}</Section>;
}

// ========== Footprint ==========

function renderFootprint(fp: FootprintLike): ReactNode {
    const sections: ReactNode[] = [];

    {
        const rows: Array<[string, string]> = [];
        if (fp.at?.position) {
            rows.push(["X", mm(fp.at.position.x)]);
            rows.push(["Y", mm(fp.at.position.y)]);
        }
        if (typeof fp.at?.rotation === "number")
            rows.push(["Orientation", `${fp.at.rotation}°`]);
        if (fp.bbox) {
            rows.push(["Height", mm(fp.bbox.h)]);
            rows.push(["Width", mm(fp.bbox.w)]);
        }
        rows.push(["Layer", fp.layer ?? ""]);
        sections.push(
            <Section key="fp-basic" title="Basic properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    {
        const rows: Array<[string, string]> = [
            ["Reference", fp.reference ?? ""],
            ["Value", fp.value ?? ""],
            [
                "Type",
                fp.attr?.through_hole
                    ? "through hole"
                    : fp.attr?.smd
                      ? "smd"
                      : "unspecified",
            ],
            ["Pads", String(fp.pads?.length ?? 0)],
            ["Library link", fp.library_link ?? ""],
            ["Description", fp.descr ?? ""],
            ["Keywords", fp.tags ?? ""],
        ];
        if (fp.properties) {
            for (const [k, v] of Object.entries(fp.properties))
                rows.push([k, v ?? ""]);
        }
        sections.push(
            <Section key="fp-props" title="Footprint properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    {
        const rows: Array<[string, string]> = [
            ["Not in schematic", yesNo(fp.attr?.board_only)],
            [
                "Exclude from position files",
                yesNo(fp.attr?.exclude_from_pos_files),
            ],
            ["Exclude from BOM", yesNo(fp.attr?.exclude_from_bom)],
        ];
        sections.push(
            <Section key="fp-fab" title="Fabrication attributes">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    {
        const rows: Array<[string, string]> = [
            ["Courtyard exempt", yesNo(fp.attr?.allow_missing_courtyard)],
            ["Clearance", mm(fp.clearance ?? 0)],
            ["Solderpaste margin", mm(fp.solder_paste_margin ?? 0)],
            ["Solderpaste margin ratio", String(fp.solder_paste_ratio ?? 0)],
            ["Zone connection", zoneConnectLabel(fp.zone_connect)],
        ];
        sections.push(
            <Section key="fp-override" title="Overrides">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    return <>{sections}</>;
}

// ========== Pad ==========

function renderPad(pad: PadLike, netName: (net: unknown) => string): ReactNode {
    const sections: ReactNode[] = [];

    {
        const rows: Array<[string, string]> = [];
        const bbox = pad.bbox;
        if (bbox) {
            rows.push(["X", mm(bbox.x)]);
            rows.push(["Y", mm(bbox.y)]);
            rows.push(["Height", mm(bbox.h)]);
            rows.push(["Width", mm(bbox.w)]);
        }
        if (typeof pad.at?.rotation === "number")
            rows.push(["Orientation", `${pad.at.rotation}°`]);
        rows.push(["Layer", pad.parent?.layer ?? ""]);
        sections.push(
            <Section key="pad-basic" title="Basic properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    {
        const rows: Array<[string, string]> = [
            ["Type", pad.type ?? ""],
            ["Shape", pad.shape ?? ""],
            [
                "Drill",
                pad.drill?.diameter != null ? mm(pad.drill.diameter) : "",
            ],
            ["Net", pad.net?.name ?? netName(pad.net)],
            ["PinNum", pad.number ?? ""],
            ["PinType", pad.pintype ?? ""],
            ["PinFunction", pad.pinfunction ?? ""],
        ];
        sections.push(
            <Section key="pad-props" title="Pad properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    return <>{sections}</>;
}

// ========== Track / LineSegment ==========

function renderLineSegment(
    track: LineSegmentLike,
    netName: (net: unknown) => string,
): ReactNode {
    const sections: ReactNode[] = [];

    {
        const rows: Array<[string, string]> = [
            ["X", track.start ? mm(track.start.x) : ""],
            ["Y", track.start ? mm(track.start.y) : ""],
            ["Width", track.width != null ? mm(track.width) : ""],
            [
                "Length",
                track.routed_length != null ? mm(track.routed_length) : "",
            ],
            ["Layer", track.layer ?? ""],
            ["Net", netName(track.net)],
        ];
        sections.push(
            <Section key="track-basic" title="Basic properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    {
        const rows: Array<[string, string]> = [
            ["End X", track.end ? mm(track.end.x) : ""],
            ["End Y", track.end ? mm(track.end.y) : ""],
        ];
        sections.push(
            <Section key="track-props" title="Track properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    return <>{sections}</>;
}

// ========== Via ==========

function renderVia(via: ViaLike, netName: (net: unknown) => string): ReactNode {
    const sections: ReactNode[] = [];

    {
        const rows: Array<[string, string]> = [];
        if (via.at?.position) {
            rows.push(["X", mm(via.at.position.x)]);
            rows.push(["Y", mm(via.at.position.y)]);
        }
        rows.push(["Net", netName(via.net)]);
        if (via.size != null) rows.push(["Diameter", mm(via.size)]);
        sections.push(
            <Section key="via-basic" title="Basic properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    {
        const layers = via.layers ?? [];
        const rows: Array<[string, string]> = [
            ["Hole", via.drill != null ? mm(via.drill) : ""],
            ["Layer Top", layers[0] ?? ""],
            ["Layer Bottom", layers[layers.length - 1] ?? ""],
            ["Via Type", via.type ?? "through-hole"],
        ];
        sections.push(
            <Section key="via-props" title="Via properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    return <>{sections}</>;
}

// ========== Zone ==========

function renderZone(
    zone: ZoneLike,
    netName: (net: unknown) => string,
): ReactNode {
    const sections: ReactNode[] = [];

    {
        const rows: Array<[string, string]> = [
            ["Name", zone.name ?? ""],
            ["Priority", String(zone.priority ?? "")],
            ["Net", zone.net_name ?? netName(zone.net)],
        ];
        sections.push(
            <Section key="zone-basic" title="Basic properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    {
        const rows: Array<[string, string]> = [
            ["File Mode", zone.fill?.mode ?? ""],
            [
                "Clearance Override",
                zone.connect_pads?.clearance != null
                    ? mm(zone.connect_pads.clearance)
                    : "",
            ],
            [
                "Minimum width",
                zone.min_thickness != null ? mm(zone.min_thickness) : "",
            ],
            ["Pad Connections", zone.connect_pads?.type ?? "Thermal reliefs"],
            [
                "Thermal Relief Gap",
                zone.fill?.thermal_gap != null ? mm(zone.fill.thermal_gap) : "",
            ],
            [
                "Thermal Relief Spoke Width",
                zone.fill?.thermal_bridge_width != null
                    ? mm(zone.fill.thermal_bridge_width)
                    : "",
            ],
        ];
        sections.push(
            <Section key="zone-props" title="Zone properties">
                {renderFieldGrid(rows)}
            </Section>,
        );
    }

    return <>{sections}</>;
}

// ========== Net（网络高亮聚合信息） ==========

function renderNetInfo(net: NetInfoLike): ReactNode {
    const layers = net.layers ? Array.from(net.layers) : [];
    const rows: Array<[string, string]> = [
        ["Net Name", net.net ?? ""],
        [
            "Routed length",
            net.routed_length != null ? mm(net.routed_length) : "",
        ],
        ["Layers Used", layers.join(",")],
    ];
    return <Section title={net.net ?? "Net"}>{renderFieldGrid(rows)}</Section>;
}

// ========== 工具 ==========

/** 数字统一格式：4 位小数 + mm，与原项目一致 */
function mm(value: number): string {
    return `${value.toFixed(4)} mm`;
}

/** 从 viewer.board.getNetName 取网络名的函数；拿不到时回退成编号字符串 */
function netNameGetter(viewer?: unknown): (net: unknown) => string {
    const board = (
        viewer as { board?: { getNetName(num: number): string } } | undefined
    )?.board;
    return (net: unknown) => {
        if (typeof net === "number") {
            if (!board) return String(net);
            try {
                return board.getNetName(net) ?? String(net);
            } catch {
                return String(net);
            }
        }
        if (typeof net === "string") return net;
        if (net && typeof net === "object" && "name" in net) {
            const name = (net as { name?: string }).name;
            return name ?? "";
        }
        return "";
    };
}

function zoneConnectLabel(value?: number | string): string {
    if (value == null) return "inherited";
    if (typeof value === "string") return value;
    switch (value) {
        case 0:
            return "inherited";
        case 1:
            return "no connection";
        case 2:
            return "thermal reliefs";
        case 3:
            return "solid fill";
        default:
            return String(value);
    }
}

function mirrorLabel(mirror?: string): string {
    if (mirror === "x") return "Around X axis";
    if (mirror === "y") return "Around Y axis";
    return "Not mirrored";
}

function yesNo(v: boolean | undefined): string {
    return v ? "Yes" : "No";
}

/** 面板里出现的固定缩写，做句首大写时保持原样，避免 "In bom" 这种观感 */
const ACRONYMS = new Set([
    "bom",
    "id",
    "pcb",
    "url",
    "drc",
    "smd",
    "tht",
    "xml",
    "api",
]);

/**
 * 统一成「首字母大写、其余小写」的句式大小写。
 * 顺带把 CamelCase 拆成空格（SchematicSymbol -> Schematic symbol），
 * 已知缩写保持全大写（In BOM）。
 */
function sentenceCase(input: string): string {
    if (!input) return input;
    const words = input
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
    return words
        .map((word, index) => {
            if (ACRONYMS.has(word)) return word.toUpperCase();
            return index === 0
                ? word.charAt(0).toUpperCase() + word.slice(1)
                : word;
        })
        .join(" ");
}

/** 标题用：每个单词首字母都大写（Schematic Symbol / Basic Properties），缩写仍保持全大写 */
function titleCase(input: string): string {
    if (!input) return input;
    const words = input
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
    return words
        .map((word) =>
            ACRONYMS.has(word)
                ? word.toUpperCase()
                : word.charAt(0).toUpperCase() + word.slice(1),
        )
        .join(" ");
}

/** KiCad 的 pin number 排序：先比较数字部分，再比较字母部分 */
function numericSort<T>(arr: T[], key: (item: T) => string | undefined): T[] {
    const collator = new Intl.Collator(undefined, {
        numeric: true,
        sensitivity: "base",
    });
    return [...arr].sort((a, b) =>
        collator.compare(key(a) ?? "", key(b) ?? ""),
    );
}

// ========== 渲染组件 ==========

/** 分组标题左侧的小图标：按标题关键词挑一个，纯线条，颜色跟随标题，不喧宾夺主 */
function SectionIcon({ title }: { title: string }) {
    const t = title.toLowerCase();
    const common = {
        width: 12,
        height: 12,
        viewBox: "0 0 12 12",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.15,
        strokeLinecap: "round" as const,
        strokeLinejoin: "round" as const,
        style: { flexShrink: 0, opacity: 0.68 } as React.CSSProperties,
        "aria-hidden": true,
    };

    if (t.includes("pin")) {
        return (
            <svg {...common}>
                <circle cx="4" cy="6" r="2.2" />
                <path d="M6.2 6H11" />
            </svg>
        );
    }
    if (t.includes("field")) {
        return (
            <svg {...common}>
                <path d="M1.6 3.2h3.1l1 1.3h4.7v5.1H1.6z" />
            </svg>
        );
    }
    if (t.includes("instance")) {
        return (
            <svg {...common}>
                <rect x="1.5" y="1.5" width="6.4" height="6.4" rx="1" />
                <path d="M4.1 10.5h6.4V4.1" />
            </svg>
        );
    }
    if (t.includes("symbol")) {
        return (
            <svg {...common}>
                <rect x="1.8" y="3.2" width="8.4" height="5.6" rx="0.8" />
                <path d="M4.2 3.2V1.6M7.8 3.2V1.6M4.2 8.8v1.6M7.8 8.8v1.6" />
            </svg>
        );
    }
    if (t.includes("footprint")) {
        return (
            <svg {...common}>
                <rect x="2.2" y="2.2" width="7.6" height="7.6" rx="0.8" />
                <circle cx="2.2" cy="2.2" r="0.9" />
                <circle cx="9.8" cy="9.8" r="0.9" />
            </svg>
        );
    }
    if (t.includes("fabrication")) {
        return (
            <svg {...common}>
                <path d="M6 1.6 10.4 4 6 6.4 1.6 4z" />
                <path d="M1.6 8 6 10.4 10.4 8" />
            </svg>
        );
    }
    if (t.includes("override")) {
        return (
            <svg {...common}>
                <path d="M8.2 1.9 10.1 3.8 4.4 9.5 1.9 10.1 2.5 7.6z" />
            </svg>
        );
    }
    if (t.includes("pad")) {
        return (
            <svg {...common}>
                <rect x="3.4" y="3.4" width="5.2" height="5.2" rx="0.8" />
                <path d="M6 .9v1.8M6 9.3v1.8M.9 6h1.8M9.3 6h1.8" />
            </svg>
        );
    }
    if (t.includes("track")) {
        return (
            <svg {...common}>
                <path d="M1.4 9.2 5 2.8h5.6" />
            </svg>
        );
    }
    if (t.includes("via")) {
        return (
            <svg {...common}>
                <circle cx="6" cy="6" r="2.1" />
                <circle cx="6" cy="6" r="4.2" />
            </svg>
        );
    }
    if (t.includes("zone")) {
        return (
            <svg {...common}>
                <path d="M1.6 4.2 4.2 1.6h4.2L10.4 3.6v4.2L7.8 10.4H3.6L1.6 8.4z" />
            </svg>
        );
    }
    // 默认（Basic properties 等）：三条滑杆
    return (
        <svg {...common}>
            <path d="M1.6 3.2h8.8M1.6 6h8.8M1.6 8.8h8.8" />
            <circle cx="4" cy="3.2" r="1.1" />
            <circle cx="8" cy="8.8" r="1.1" />
        </svg>
    );
}

/** 可折叠分组：点标题切换显隐，默认展开；每组一个色相，左侧竖条 + 淡色带标出归属 */
function Section({ title, children }: { title: string; children: ReactNode }) {
    const [open, set_open] = useState(true);
    const tone = sectionTone(title);
    return (
        <div>
            <button
                type="button"
                style={{
                    ...sectionTitleStyle,
                    color: withAlpha(tone, 0.92),
                    paddingLeft: 11,
                    borderLeft: `2px solid ${withAlpha(tone, 0.6)}`,
                    /* 色带只压在左边标题文本后面，60% 之后完全透明，右侧不留色块 */
                    backgroundImage: `linear-gradient(90deg, ${withAlpha(tone, 0.14)}, rgba(0, 0, 0, 0) 60%)`,
                }}
                onClick={() => set_open((v) => !v)}
                aria-expanded={open}
                title={open ? "Collapse" : "Expand"}>
                <span style={sectionCaretStyle}>{open ? "▾" : "▸"}</span>
                <SectionIcon title={title} />
                <span>{titleCase(title)}</span>
            </button>
            {open && children}
        </div>
    );
}

function renderFieldGrid(fields: Array<[string, string]>): ReactNode {
    if (fields.length === 0) return <div style={emptyHintStyle}>—</div>;
    return (
        <div>
            {fields.map(([label, value]) => (
                <Row key={label} label={label} value={value || "—"} />
            ))}
        </div>
    );
}

/** 值容易很长的字段：单行省略 + 悬停看全量，避免把整张表格撑宽 */
const LONG_VALUE_LABELS = new Set(["footprint", "datasheet", "description"]);

/** #rrggbb + alpha → rgba()，用来给同一种色相做不同浓度的描边 / 底色 */
function withAlpha(hex: string, alpha: number): string {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * 值统一用一个颜色，只保留「空值更淡」这一档。
 *
 * 移植到 dsh 时这几个色从写死的十六进制换成了变量：`#7fd8ec` / `#8fb4dd` 是为
 * lite 的深色石墨底调的，而这里的面板跟着宿主主题走，写死就没法跟。变量在
 * theme.ts 里定义，想单独调属性栏的配色不用再改这个文件。
 */
const VALUE_COLOR = "var(--ecad-value)";
const NONE_COLOR = "var(--panel-text-faint)";

function valueColor(_label: string, value: string): string | undefined {
    const v = value.trim();
    if (v === "—" || v === "") return NONE_COLOR;
    return VALUE_COLOR;
}

/** 所有分组标题共用一个强调色，不再一组一个色相 */
const SECTION_TONE = "var(--ecad-section)";

function sectionTone(_title: string): string {
    return SECTION_TONE;
}

/** 面板总标题和分组标题同色，保持整栏只有一套配色 */
function panelTone(_title: string): string {
    return SECTION_TONE;
}

function Row({ label, value }: { label: string; value: string }) {
    const lowered = label.toLowerCase();
    const is_uuid = lowered === "uuid" && value !== "—";
    const is_long = LONG_VALUE_LABELS.has(lowered) && value !== "—";
    const tone = valueColor(label, value);

    return (
        <div className="prop-row" style={rowStyle}>
            <div style={keyCellStyle}>{sentenceCase(label)}</div>
            <div style={valWrapStyle}>
                {is_uuid ? (
                    <TruncatedValue value={value} display={shortUuid(value)} />
                ) : is_long ? (
                    <TruncatedValue value={value} />
                ) : (
                    <span
                        style={
                            tone
                                ? { ...valTextStyle, color: tone }
                                : valTextStyle
                        }>
                        {value}
                    </span>
                )}
            </div>
        </div>
    );
}

/**
 * 固定 36 字符的 uuid、或者很长的 Footprint / Datasheet / Description：
 * 都只占一行的宽度，超出用省略号；悬停 / 点击弹出一张小卡片显示完整值，卡片里带 Copy 按钮。
 */
function shortUuid(value: string): string {
    if (value.length <= 20) return value;
    return `${value.slice(0, 13)}…${value.slice(-4)}`;
}

function TruncatedValue({
    value,
    display,
}: {
    value: string;
    display?: string;
}) {
    const wrap_ref = useRef<HTMLDivElement>(null);
    const [hovered, set_hovered] = useState(false);
    const [pinned, set_pinned] = useState(false);
    const [copied, set_copied] = useState(false);
    const [anchor, set_anchor] = useState<{
        right: number;
        top: number;
    } | null>(null);
    const copy_timer = useRef<number | undefined>(undefined);
    const hide_timer = useRef<number | undefined>(undefined);

    useEffect(
        () => () => {
            window.clearTimeout(copy_timer.current);
            window.clearTimeout(hide_timer.current);
        },
        [],
    );

    /**
     * 用 fixed 定位并贴住单元格右边，这样浮层不会被面板的滚动容器裁掉。
     * top 紧贴单元格底部（不留缝隙），否则鼠标移向浮层时会穿过空隙触发 mouseleave。
     */
    const place = () => {
        const el = wrap_ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        set_anchor({ right: window.innerWidth - r.right, top: r.bottom });
    };

    /** 移出时延迟收起，给鼠标留出跨到浮层上的时间 */
    const schedule_hide = () => {
        window.clearTimeout(hide_timer.current);
        hide_timer.current = window.setTimeout(() => set_hovered(false), 180);
    };

    const cancel_hide = () => {
        window.clearTimeout(hide_timer.current);
        set_hovered(true);
    };

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(value);
            set_copied(true);
            window.clearTimeout(copy_timer.current);
            copy_timer.current = window.setTimeout(
                () => set_copied(false),
                1200,
            );
        } catch {
            // 非安全上下文 / 无剪贴板权限时静默失败
        }
        // 复制后先让 "Copied" 停留一下，再自动收起，避免卡片赖在屏幕上
        set_pinned(false);
        window.clearTimeout(hide_timer.current);
        hide_timer.current = window.setTimeout(() => set_hovered(false), 900);
    };

    const open = hovered || pinned;

    /** 兜底收起：点面板外面、或者面板滚动导致定位失效时，卡片不该赖着不走 */
    useEffect(() => {
        if (!open) return;
        const on_pointer_down = (e: PointerEvent) => {
            const el = wrap_ref.current;
            if (el && e.target instanceof Node && el.contains(e.target)) return;
            set_hovered(false);
            set_pinned(false);
        };
        const on_scroll = () => {
            set_hovered(false);
            set_pinned(false);
        };
        document.addEventListener("pointerdown", on_pointer_down, true);
        window.addEventListener("scroll", on_scroll, true);
        return () => {
            document.removeEventListener("pointerdown", on_pointer_down, true);
            window.removeEventListener("scroll", on_scroll, true);
        };
    }, [open]);

    return (
        <div
            ref={wrap_ref}
            style={uuidWrapStyle}
            onMouseEnter={() => {
                place();
                cancel_hide();
            }}
            onMouseLeave={schedule_hide}>
            <div
                style={uuidCellStyle}
                onClick={() => {
                    place();
                    set_pinned((v) => !v);
                }}
                onDoubleClick={copy}>
                {display ?? value}
            </div>

            {open && anchor && (
                <div
                    style={{
                        ...uuidPopoverStyle,
                        right: anchor.right,
                        top: anchor.top,
                    }}
                    onMouseEnter={cancel_hide}
                    onMouseLeave={schedule_hide}>
                    <span style={uuidFullStyle}>{value}</span>
                    <button
                        type="button"
                        style={uuidCopyButtonStyle}
                        onClick={copy}>
                        {copied ? "Copied" : "Copy"}
                    </button>
                </div>
            )}
        </div>
    );
}

// ========== 样式 ==========

const panelStyle: React.CSSProperties = {
    width: "100%",
    background: "transparent",
    overflowY: "auto",
    height: "100%",
    fontFamily: "var(--panel-font-family)",
    fontSize: "var(--panel-font-size)",
    color: "var(--panel-text)",
};

const panelTitleStyle: React.CSSProperties = {
    padding: "8px 10px",
    fontSize: 12,
    fontWeight: 600,
    color: "var(--panel-text)",
    borderBottom: "1px solid var(--panel-line-strong)",
    flexShrink: 0,
};

const sectionTitleStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: 6,
    width: "100%",
    padding: "5px 10px 4px",
    fontSize: 11,
    fontWeight: 600,
    fontFamily: "inherit",
    textAlign: "left",
    color: "var(--panel-text-dim)",
    background: "var(--panel-section-bg)",
    borderTop: "1px solid var(--panel-line)",
    borderBottom: "1px solid var(--panel-line)",
    borderLeft: "none",
    borderRight: "none",
    cursor: "pointer",
    userSelect: "none",
    /* 滚动时分组标题钉在面板顶部，长列表里不至于迷路 */
    position: "sticky",
    top: 0,
    zIndex: 5,
    backdropFilter: "blur(8px)",
};

const sectionCaretStyle: React.CSSProperties = {
    width: 9,
    flexShrink: 0,
    fontSize: 9,
    lineHeight: 1,
    color: "var(--panel-text-faint)",
};

const emptyHintStyle: React.CSSProperties = {
    flex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "var(--panel-text-faint)",
    fontSize: 12,
    padding: 20,
};

/** 「所属封装」跳转条：一行紧凑按钮，悬停才铺底色 */
const parentLinkStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "baseline",
    gap: 6,
    width: "100%",
    padding: "5px 12px",
    border: "none",
    borderBottom: "1px solid var(--panel-line)",
    background: "transparent",
    textAlign: "left",
    cursor: "pointer",
    fontSize: 11,
    color: "var(--panel-accent)",
};

const parentLinkLabelStyle: React.CSSProperties = {
    color: "var(--panel-text-faint)",
};

const parentLinkValueStyle: React.CSSProperties = {
    fontWeight: 600,
    color: "var(--panel-accent)",
};

/** 一行属性：键列固定、值列可压缩，行之间只留极淡分隔线（不再画表格网格） */
const rowStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "baseline",
    gap: 8,
    padding: "4px 10px",
    fontSize: "var(--panel-font-size)",
    borderBottom: "1px solid var(--panel-line)",
};

const keyCellStyle: React.CSSProperties = {
    flex: "0 0 auto",
    minWidth: 78,
    color: "var(--panel-text-dim)",
    whiteSpace: "nowrap",
};

const valWrapStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    color: "var(--panel-text)",
};

const valTextStyle: React.CSSProperties = {
    color: "var(--panel-text)",
    wordBreak: "break-word",
};

/** 可能很长的值单元格：始终单行，超出用省略号，完整值见悬浮卡片 */
const uuidCellStyle: React.CSSProperties = {
    /* 和普通属性值同色：uuid / Footprint / Datasheet / Description 只是多了一个省略+复制，
     颜色不该和别的值不一样 */
    color: VALUE_COLOR,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    cursor: "pointer",
};

const uuidWrapStyle: React.CSSProperties = {
    position: "relative",
    minWidth: 0,
    width: "100%",
};

/** 完整 uuid 浮层：单行小胶囊，贴单元格右边展开，靠 fixed 逃出面板的裁剪 */
const uuidPopoverStyle: React.CSSProperties = {
    position: "fixed",
    zIndex: 60,
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    padding: "3px 4px 3px 9px",
    whiteSpace: "nowrap",
    background: "var(--panel-popover-bg)",
    border: "1px solid var(--panel-line-strong)",
    borderRadius: 6,
    boxShadow: "0 6px 16px rgba(33, 59, 48, 0.18)",
};

const uuidFullStyle: React.CSSProperties = {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: 11,
    letterSpacing: "0.1px",
    color: "var(--panel-text)",
    whiteSpace: "nowrap",
    userSelect: "all",
};

const uuidCopyButtonStyle: React.CSSProperties = {
    padding: "1px 7px",
    fontSize: 10,
    lineHeight: 1.6,
    color: "var(--panel-text)",
    background: "var(--panel-hover)",
    border: "1px solid var(--panel-line-strong)",
    borderRadius: 4,
    cursor: "pointer",
    whiteSpace: "nowrap",
};
