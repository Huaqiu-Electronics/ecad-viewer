/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { Angle, BBox, Arc as MathArc, Matrix3, Vec2 } from "../../base/math";
import { BezierCurve } from "../../base/math";

import {
    Arc,
    Circle,
    Color,
    Polygon,
    Polyline,
    Renderer,
} from "../../graphics";
import { type SchematicTheme } from "../../kicad";
import * as schematic_items from "../../kicad/schematic";
import { TextAttributes } from "../../kicad/text";
import { LibText, SchField, SchText, StrokeFont } from "../../kicad/text";
import { LayerNames, LayerSet, ViewLayer } from "./layers";
import { NET_HIGHLIGHT, find_net, type NetHighlightTrace } from "./net-highlight";
import { BaseSchematicPainter, SchematicItemPainter } from "./painters/base";
import {
    GlobalLabelPainter,
    HierarchicalLabelPainter,
    HierarchicalSheetPinPainter,
    NetLabelPainter,
} from "./painters/label";
import { PinPainter } from "./painters/pin";
import {
    LibSymbolPainter,
    SchematicSymbolPainter,
    type SymbolTransform,
} from "./painters/symbol";

class RectanglePainter extends SchematicItemPainter {
    classes = [schematic_items.Rectangle];

    layers_for(item: schematic_items.Rectangle) {
        return [LayerNames.notes];
    }

    paint(layer: ViewLayer, r: schematic_items.Rectangle) {
        const pts = [
            r.start,
            new Vec2(r.end.x, r.start.y),
            r.end,
            new Vec2(r.start.x, r.end.y),
            r.start,
        ];

        this.#fill(layer, r, pts);
        this.#stroke(layer, r, pts);
    }

    #stroke(layer: ViewLayer, r: schematic_items.Rectangle, pts: Vec2[]) {
        const { width, color } = this.determine_stroke(layer, r);

        if (!width || !color) {
            return;
        }

        this.gfx.line(
            new Polyline(
                pts,
                r.stroke?.width || this.gfx.state.stroke_width,
                color,
            ),
        );
    }

    #fill(layer: ViewLayer, r: schematic_items.Rectangle, pts: Vec2[]) {
        const color = this.determine_fill(layer, r);

        if (!color) {
            return;
        }

        this.gfx.polygon(new Polygon(pts, color));
    }
}

class PolylinePainter extends SchematicItemPainter {
    classes = [schematic_items.Polyline];

    layers_for(item: schematic_items.Polyline) {
        return [LayerNames.notes];
    }

    paint(layer: ViewLayer, pl: schematic_items.Polyline) {
        this.#fill(layer, pl);
        this.#stroke(layer, pl);
    }

    #stroke(layer: ViewLayer, pl: schematic_items.Polyline) {
        const { width, color } = this.determine_stroke(layer, pl);

        if (!width || !color) {
            return;
        }

        this.gfx.line(new Polyline(pl.pts, width, color));
    }

    #fill(layer: ViewLayer, pl: schematic_items.Polyline) {
        const color = this.determine_fill(layer, pl);

        if (!color) {
            return;
        }

        this.gfx.polygon(new Polygon(pl.pts, color));
    }
}

class WirePainter extends SchematicItemPainter {
    classes = [schematic_items.Wire];

    layers_for(item: schematic_items.Wire) {
        return [LayerNames.wire, LayerNames.interactive];
    }

    paint(layer: ViewLayer, w: schematic_items.Wire) {
        this.gfx.line(
            new Polyline(w.pts, this.gfx.state.stroke_width, this.theme.wire),
        );
    }
}

class BusPainter extends SchematicItemPainter {
    classes = [schematic_items.Bus];

    layers_for(item: schematic_items.Bus) {
        return [LayerNames.wire, LayerNames.interactive];
    }

    paint(layer: ViewLayer, w: schematic_items.Bus) {
        this.gfx.line(
            new Polyline(
                w.pts,
                schematic_items.DefaultValues.bus_width,
                this.theme.bus,
            ),
        );
    }
}

class BusEntryPainter extends SchematicItemPainter {
    classes = [schematic_items.BusEntry];

    layers_for(item: schematic_items.BusEntry) {
        return [LayerNames.junction, LayerNames.interactive];
    }

    paint(layer: ViewLayer, be: schematic_items.BusEntry) {
        this.gfx.line(
            new Polyline(
                [be.at.position, be.at.position.add(be.size)],
                schematic_items.DefaultValues.wire_width,
                this.theme.wire,
            ),
        );
    }
}

class CirclePainter extends SchematicItemPainter {
    classes = [schematic_items.Circle];

    layers_for(item: schematic_items.Circle) {
        return [LayerNames.notes];
    }

    paint(layer: ViewLayer, c: schematic_items.Circle) {
        this.#fill(layer, c);
        this.#stroke(layer, c);
    }

    #stroke(layer: ViewLayer, c: schematic_items.Circle) {
        const { width, color } = this.determine_stroke(layer, c);

        if (!width || !color) {
            return;
        }

        this.gfx.arc(
            new Arc(
                c.center,
                c.radius,
                new Angle(0),
                new Angle(Math.PI * 2),
                width,
                color,
            ),
        );
    }

    #fill(layer: ViewLayer, c: schematic_items.Circle) {
        const color = this.determine_fill(layer, c);

        if (!color) {
            return;
        }

        this.gfx.circle(new Circle(c.center, c.radius, color));
    }
}

class ArcPainter extends SchematicItemPainter {
    classes = [schematic_items.Arc];

    layers_for(item: schematic_items.Arc) {
        return [LayerNames.notes];
    }

    paint(layer: ViewLayer, a: schematic_items.Arc) {
        const arc = MathArc.from_three_points(
            a.start,
            a.mid,
            a.end,
            a.stroke?.width,
        );

        this.#fill(layer, a, arc);
        this.#stroke(layer, a, arc);
    }

    #stroke(layer: ViewLayer, a: schematic_items.Arc, arc: MathArc) {
        const { width, color } = this.determine_stroke(layer, a);

        if (!width || !color) {
            return;
        }

        this.gfx.arc(
            new Arc(
                arc.center,
                arc.radius,
                arc.start_angle,
                arc.end_angle,
                width,
                color,
            ),
        );
    }

    #fill(layer: ViewLayer, a: schematic_items.Arc, arc: MathArc) {
        const color = this.determine_fill(layer, a);

        if (!color) {
            return;
        }

        this.gfx.polygon(new Polygon(arc.to_polygon(), color));
    }
}

class BezierPainter extends SchematicItemPainter {
    classes = [schematic_items.Bezier];

    layers_for(item: schematic_items.Bezier) {
        return [LayerNames.notes];
    }

    paint(layer: ViewLayer, b: schematic_items.Bezier) {
        // Assume b.pts is an array of Vec2 control points for the Bezier curve
        if (!b.pts || b.pts.length < 4) {
            return;
        }

        this.#fill(layer, b);
        this.#stroke(layer, b);
    }

    #stroke(layer: ViewLayer, b: schematic_items.Bezier) {
        const { width, color } = this.determine_stroke(layer, b);

        if (!width || !color) {
            return;
        }

        // Draw the Bezier curve as a polyline approximation
        const curve = new BezierCurve(b.pts);
        const polyline = curve.toPolyline(32); // 32 segments for smoothness
        this.gfx.line(new Polyline(polyline, width, color));
    }

    #fill(layer: ViewLayer, b: schematic_items.Bezier) {
        const color = this.determine_fill(layer, b);

        if (!color) {
            return;
        }

        // Fill the Bezier curve as a closed polygon if appropriate
        const curve = new BezierCurve(b.pts);
        const polyline = curve.toPolyline(32);
        this.gfx.polygon(new Polygon(polyline, color));
    }
}
class JunctionPainter extends SchematicItemPainter {
    classes = [schematic_items.Junction];

    layers_for(item: schematic_items.Junction) {
        return [LayerNames.junction, LayerNames.interactive];
    }

    paint(layer: ViewLayer, j: schematic_items.Junction) {
        const color = this.theme.junction;
        this.gfx.circle(
            new Circle(j.at.position, (j.diameter || 1) / 2, color),
        );
    }
}

class NoConnectPainter extends SchematicItemPainter {
    classes = [schematic_items.NoConnect];

    layers_for(item: schematic_items.NoConnect) {
        return [LayerNames.junction, LayerNames.interactive];
    }

    paint(layer: ViewLayer, nc: schematic_items.NoConnect): void {
        const color = this.theme.no_connect;
        const width = schematic_items.DefaultValues.line_width;
        const size = schematic_items.DefaultValues.noconnect_size / 2;

        this.gfx.state.push();
        this.gfx.state.matrix.translate_self(
            nc.at.position.x,
            nc.at.position.y,
        );

        this.gfx.line(
            new Polyline(
                [new Vec2(-size, -size), new Vec2(size, size)],
                width,
                color,
            ),
        );

        this.gfx.line(
            new Polyline(
                [new Vec2(size, -size), new Vec2(-size, size)],
                width,
                color,
            ),
        );

        this.gfx.state.pop();
    }
}

class TextPainter extends SchematicItemPainter {
    classes = [schematic_items.Text];

    layers_for(item: schematic_items.Text) {
        return [LayerNames.notes];
    }

    paint(layer: ViewLayer, t: schematic_items.Text) {
        if (t.effects.hide || !t.text) {
            return;
        }

        const schtext = new SchText(t.shown_text);

        schtext.apply_at(t.at);
        schtext.apply_effects(t.effects);

        const font_color = t.effects.font.color;
        if (font_color.is_transparent_black) {
            // The color was not specified.
            const text_color = this.theme.note;
            schtext.attributes.color = this.dim_if_needed(text_color);
        } else {
            schtext.attributes.color = this.dim_if_needed(font_color);
        }

        this.gfx.state.push();
        StrokeFont.default().draw(
            this.gfx,
            schtext.shown_text,
            schtext.text_pos,
            schtext.attributes,
        );
        this.gfx.state.pop();
    }
}

class ImagePainter extends SchematicItemPainter {
    classes = [schematic_items.Image];

    layers_for(item: schematic_items.Image) {
        return [LayerNames.bitmap];
    }

    paint(layer: ViewLayer, t: schematic_items.Image) {
        const img = t.img;
        if (!img.complete) throw new Error("Image not ready");
        this.gfx.state.push();
        // No PPI here on purpose: KiCad renders schematic bitmaps at a fixed
        // 300 PPI and ignores the density embedded in the image file.
        this.gfx.image(img, t.at.position.x, t.at.position.y, t.scale);
        this.gfx.state.pop();
    }
}

class PropertyPainter extends SchematicItemPainter {
    classes = [schematic_items.Property];

    layers_for(item: schematic_items.Property) {
        return [LayerNames.symbol_field, LayerNames.interactive];
    }

    paint(layer: ViewLayer, p: schematic_items.Property) {
        // KiCad 10 起字段的隐藏标记写在 property 层级 (hide yes)，旧版本写在
        // effects 里，两处都要判断，否则隐藏的 Value 等字段会被画出来。
        if (p.hide || p.effects.hide) {
            return;
        }

        const symbol = p.parent instanceof schematic_items.SchematicSymbol ? p.parent : undefined;

        let text = p.shown_text;

        if(symbol && p.name == "Reference"){
            text = symbol.reference_for(this.view_painter.sheet_path);
            if (symbol.unit) {
                text += symbol.unit_suffix;
            }
        } else if (p.name == "Sheetfile") {
            text = `File: ${text}`;
        }

        if(!text) return;

        let color = this.theme.fields;
        if (p.parent instanceof schematic_items.SchematicSheet) {
            color = this.theme.sheet_fields;
        }

        const font_color = p.effects.font.color;
        if (font_color.is_transparent_black) {
            // The color was not specified.
            switch (p.name) {
                case "Reference":
                    color = this.theme.reference;
                    break;
                case "Value":
                    color = this.theme.value;
                    break;
                case "Sheet name":
                    color = this.theme.sheet_name;
                    break;
                case "Sheet file":
                    color = this.theme.sheet_filename;
                    break;
            }

            color = this.dim_if_needed(color);
        } else {
            color = this.dim_if_needed(font_color);
        }

        const parent = p.parent as schematic_items.SchematicSymbol;
        const transform = this.view_painter.current_symbol_transform;
        const matrix = transform?.matrix ?? Matrix3.identity();


        const schfield = new SchField(text, {
            position: parent.at.position.multiply(10000),
            transform: matrix,
            is_symbol: parent instanceof schematic_items.SchematicSymbol,
        });

        schfield.apply_effects(p.effects);
        schfield.attributes.angle = Angle.from_degrees(p.at.rotation);

        // Position is tricky. KiCAD's parser calls into SCH_FIELD::SetPosition
        // when parsing which sets the position relative to the parent transform
        // but KiCanvas doesn't do any of that. So we have to do that transform
        // here.
        let rel_position = p.at.position
            .multiply(10000)
            .sub(schfield.parent!.position);
        rel_position = matrix.inverse().transform(rel_position);
        rel_position = rel_position.add(schfield.parent!.position);

        schfield.text_pos = rel_position;

        const orient = schfield.draw_rotation;
        const bbox = schfield.bounding_box;
        const pos = bbox.center;

        schfield.attributes.angle = orient;
        schfield.attributes.h_align = "center";
        schfield.attributes.v_align = "center";
        schfield.attributes.stroke_width =
            schfield.get_effective_text_thickness(
                schematic_items.DefaultValues.line_width * 10000,
            );
        schfield.attributes.color = color;

        const bbox_pts = Matrix3.scaling(0.0001, 0.0001).transform_all([
            bbox.top_left,
            bbox.top_right,
            bbox.bottom_right,
            bbox.bottom_left,
            bbox.top_left,
        ]);

        if (layer.name == LayerNames.interactive) {
            // drawing text is expensive, just draw the bbox for the interactive layer.
            this.gfx.line(new Polyline(Array.from(bbox_pts), 0.1, Color.white));
        } else {
            this.gfx.state.push();
            StrokeFont.default().draw(
                this.gfx,
                schfield.shown_text,
                pos,
                schfield.attributes,
            );
            this.gfx.state.pop();
        }
    }
}

class LibTextPainter extends SchematicItemPainter {
    classes = [schematic_items.LibText];

    layers_for(item: schematic_items.LibText) {
        return [LayerNames.symbol_foreground];
    }

    paint(layer: ViewLayer, lt: schematic_items.LibText) {
        if (lt.effects.hide || !lt.text) {
            return;
        }

        const current_symbol_transform =
            this.view_painter.current_symbol_transform!;

        const libtext = new LibText(lt.shown_text);

        libtext.apply_effects(lt.effects);
        libtext.apply_at(lt.at);
        libtext.apply_symbol_transformations(current_symbol_transform);

        libtext.attributes.color = this.dim_if_needed(
            this.theme.component_outline,
        );

        // This gets the absolute world coordinates where the text should
        // be drawn.
        const pos = libtext.world_pos;

        // world_pos already applies v_align, so set it to center to draw
        // the text in the right spot.
        // Note: I'm not sure why it doesn't clear h_align like SchField
        // does.
        libtext.attributes.v_align = "center";

        this.gfx.state.push();
        this.gfx.state.matrix = Matrix3.identity();

        StrokeFont.default().draw(
            this.gfx,
            libtext.shown_text,
            pos,
            libtext.attributes,
        );

        // this.paint_debug(bbox);

        this.gfx.state.pop();
    }

    paint_debug(bbox: BBox) {
        this.gfx.line(
            Polyline.from_BBox(
                bbox.scale(1 / 10000),
                0.127,
                new Color(0, 0, 1, 1),
            ),
        );

        this.gfx.circle(
            new Circle(
                bbox.center.multiply(1 / 10000),
                0.2,
                new Color(0, 1, 0, 1),
            ),
        );
    }
}

class PaperPainter extends SchematicItemPainter {
    override classes = [BBox];
    layers_for(item: schematic_items.SchematicSheet) {
        return [LayerNames.drawing_sheet_bg];
    }

    paint(layer: ViewLayer, ss: BBox) {
        if (layer.name == LayerNames.drawing_sheet_bg) {
            // The paper background follows the active theme, not a hardcoded white.
            this.gfx.polygon(Polygon.from_BBox(ss, this.theme.background));
        }
    }
}

class SchematicSheetPainter extends SchematicItemPainter {
    classes = [schematic_items.SchematicSheet];

    layers_for(item: schematic_items.SchematicSheet) {
        return [
            LayerNames.interactive,
            LayerNames.sheet,
            LayerNames.symbol_foreground,
            LayerNames.symbol_background,
            LayerNames.symbol_field,
        ];
    }

    paint(layer: ViewLayer, ss: schematic_items.SchematicSheet) {
        const outline_color = this.theme.sheet;
        const fill_color = this.theme.sheet_background;
        const bbox = new BBox(
            ss.at.position.x,
            ss.at.position.y,
            ss.size.x,
            ss.size.y,
        );

        // A transparent sheet_background means "same as the canvas" (KiCad's
        // default). Passing it to gfx.polygon() would make prep_polygon()
        // substitute renderer.state.fill (theme.note), painting sheet symbols
        // in the bright note colour.
        const show_fill = !fill_color.is_transparent_black;

        if (layer.name == LayerNames.interactive && show_fill) {
            this.gfx.polygon(Polygon.from_BBox(bbox.grow(3), fill_color));
        }

        if (layer.name == LayerNames.symbol_background && show_fill) {
            this.gfx.polygon(Polygon.from_BBox(bbox, fill_color));
        }

        if (layer.name == LayerNames.symbol_foreground) {
            this.gfx.line(
                Polyline.from_BBox(
                    bbox,
                    this.gfx.state.stroke_width,
                    outline_color,
                ),
            );
        }

        if (layer.name == LayerNames.symbol_field) {
            for (const property of ss.properties.values()) {
                this.view_painter.paint_item(layer, property);
            }
        }
    }
}

class TablePainter extends SchematicItemPainter {
    classes = [schematic_items.Table];

    layers_for(item: schematic_items.Table) {
        return [LayerNames.notes];
    }

    paint(layer: ViewLayer, table: schematic_items.Table) {
        const strokeColor = table.border?.stroke?.color
            ? new Color(
                  table.border.stroke.color.r,
                  table.border.stroke.color.g,
                  table.border.stroke.color.b,
                  table.border.stroke.color.a,
              )
            : this.theme.note;
        const strokeWidth = table.border?.stroke?.width && table.border.stroke.width > 0 ? table.border.stroke.width : 0.1;

        if (table.border?.external) {
            const bbox = table.bbox;
            this.gfx.line(
                Polyline.from_BBox(bbox, strokeWidth, strokeColor),
            );
        }

        if (table.separators?.rows || table.separators?.cols) {
            const sepStrokeColor = table.separators.stroke?.color
                ? new Color(
                      table.separators.stroke.color.r,
                      table.separators.stroke.color.g,
                      table.separators.stroke.color.b,
                      table.separators.stroke.color.a,
                  )
                : strokeColor;
            const sepStrokeWidth = table.separators.stroke?.width && table.separators.stroke.width > 0 ? table.separators.stroke.width : strokeWidth;

            if (table.separators.cols && table.column_widths.length > 0) {
                const bbox = table.bbox;
                let x = bbox.x;
                for (const width of table.column_widths) {
                    x += width;
                    this.gfx.line(
                        new Polyline(
                            [
                                new Vec2(x, bbox.y),
                                new Vec2(x, bbox.y2),
                            ],
                            sepStrokeWidth,
                            sepStrokeColor,
                        ),
                    );
                }
            }

            if (table.separators.rows && table.row_heights.length > 0) {
                const bbox = table.bbox;
                let y = bbox.y;
                for (const height of table.row_heights) {
                    y += height;
                    this.gfx.line(
                        new Polyline(
                            [
                                new Vec2(bbox.x, y),
                                new Vec2(bbox.x2, y),
                            ],
                            sepStrokeWidth,
                            sepStrokeColor,
                        ),
                    );
                }
            }
        }

        for (const cell of table.cells) {
            const cellBbox = cell.bbox;

            if (cell.stroke) {
                const cellStrokeColor = cell.stroke.color
                    ? new Color(
                          cell.stroke.color.r,
                          cell.stroke.color.g,
                          cell.stroke.color.b,
                          cell.stroke.color.a,
                      )
                    : strokeColor;
                const cellStrokeWidth = cell.stroke.width && cell.stroke.width > 0 ? cell.stroke.width : strokeWidth;
                this.gfx.line(
                    Polyline.from_BBox(cellBbox, cellStrokeWidth, cellStrokeColor),
                );
            }

            if (cell.fill && cell.fill.type !== "none") {
                const fillColor = cell.fill.color
                    ? new Color(
                          cell.fill.color.r,
                          cell.fill.color.g,
                          cell.fill.color.b,
                          cell.fill.color.a,
                      )
                    : this.theme.note;
                this.gfx.polygon(Polygon.from_BBox(cellBbox, fillColor));
            }

            if (cell.text && cell.text.trim()) {
                const attrs = new TextAttributes();
                attrs.size = new Vec2(1.27 * 10000, 1.27 * 10000);
                attrs.stroke_width = 0.15 * 10000;
                attrs.color = strokeColor;
                attrs.h_align = "left";
                attrs.v_align = "top";

                const textX = (cellBbox.x + cell.margins.x) * 10000;
                const textY = (cellBbox.y + cell.margins.y) * 10000;

                this.gfx.state.push();
                StrokeFont.default().draw(
                    this.gfx,
                    cell.text,
                    new Vec2(textX, textY),
                    attrs,
                );
                this.gfx.state.pop();
            }
        }
    }
}

export class SchematicPainter extends BaseSchematicPainter {
    override theme: SchematicTheme;

    public sheet_path?: string;

    pin_transform: Map<schematic_items.PinInstance, SymbolTransform> =
        new Map();

    constructor(gfx: Renderer, layers: LayerSet, theme: SchematicTheme, sheet_path?: string) {
        super(gfx, layers, theme);
        this.theme = theme;
        this.sheet_path = sheet_path;
        this.painter_list = [
            new RectanglePainter(this, gfx),
            new PolylinePainter(this, gfx),
            new WirePainter(this, gfx),
            new BusPainter(this, gfx),
            new BusEntryPainter(this, gfx),
            new CirclePainter(this, gfx),
            new ArcPainter(this, gfx),
            new JunctionPainter(this, gfx),
            new NoConnectPainter(this, gfx),
            new TextPainter(this, gfx),
            new LibTextPainter(this, gfx),
            new PinPainter(this, gfx),
            new LibSymbolPainter(this, gfx),
            new PropertyPainter(this, gfx),
            new SchematicSymbolPainter(this, gfx),
            new NetLabelPainter(this, gfx),
            new GlobalLabelPainter(this, gfx),
            new HierarchicalLabelPainter(this, gfx),
            new HierarchicalSheetPinPainter(this, gfx),
            new SchematicSheetPainter(this, gfx),
            new ImagePainter(this, gfx),
            new TablePainter(this, gfx),
            new PaperPainter(this, gfx),
            new BezierPainter(this, gfx),
        ];
    }

    /**
     * 高亮一组网络：追踪出属于这些网络的导线，用紫色"柔晕 + 加粗亮芯"
     * 描边到 :NetHighlight 图层（颜色对齐 KiCad 内部网络高亮）。
     *
     * 与 board 侧的 paint_net 对应——绘制细节留在 painter，viewer 只负责协调
     * （收拢相机）。没追踪到任何导线时返回 null。
     */
    paint_net(
        doc: schematic_items.KicadSch,
        names: string[],
    ): NetHighlightTrace | null {
        const net = find_net(doc, names);

        if (!net.wires.length) {
            return null;
        }

        const layer = this.layers.by_name(LayerNames.net_highlight)!;
        layer.clear();

        this.gfx.start_layer(layer.name);

        // ① 标签与电源符号按原样绘制，保证文字仍然可读
        for (const item of [...net.labels, ...net.power_symbols]) {
            this.paint_item(layer, item);
        }

        // ② 外发光：宽而半透明的紫色垫底
        for (const wire of net.wires) {
            this.gfx.line(wire.pts, NET_HIGHLIGHT.glow_width, NET_HIGHLIGHT.glow);
        }

        // ③ 亮芯：细一档但完全不透明，压在光晕之上
        for (const wire of net.wires) {
            this.gfx.line(wire.pts, NET_HIGHLIGHT.width, NET_HIGHLIGHT.color);
        }

        // ④ 接入点不另画标记：加粗亮芯与柔晕在端点自然汇聚成亮斑

        const graphics = this.gfx.end_layer();

        if (graphics) {
            layer.graphics = graphics;
            graphics.composite_operation = "source-over";
        }

        return net;
    }
}
