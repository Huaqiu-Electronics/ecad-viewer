/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { Color } from "../../base/color";
import type { BoardTheme, Theme } from "../../kicad/theme";
import kicad_default from "./kicad-default";

/**
 * Light canvas theme: light schematic sheet, light PCB background and light 3D
 * background. Schematic colors follow KiCad's built-in "KiCad Default" theme;
 * PCB layer colors are adapted for a light background so that silkscreen,
 * outlines and labels remain legible.
 */
const board: BoardTheme = {
    ...kicad_default.board,
    background: Color.from_css("rgb(245, 244, 239)"),
    grid: Color.from_css("rgb(181, 181, 181)"),
    grid_axes: Color.from_css("rgb(132, 132, 132)"),

    anchor: Color.from_css("rgb(220, 0, 180)"),
    aux_items: Color.from_css("rgb(90, 90, 90)"),
    b_adhes: Color.from_css("rgb(0, 0, 132)"),
    b_crtyd: Color.from_css("rgb(0, 140, 180)"),
    b_fab: Color.from_css("rgb(150, 150, 150)"),
    b_mask: Color.from_css("rgba(2, 180, 170, 0.300)"),
    b_paste: Color.from_css("rgba(60, 150, 150, 0.300)"),
    b_silks: Color.from_css("rgb(96, 96, 96)"),
    cmts_user: Color.from_css("rgb(60, 110, 180)"),
    copper: {
        ...kicad_default.board.copper,
        b: Color.from_css("rgb(52, 101, 200)"),
    },
    cursor: Color.from_css("rgb(40, 40, 40)"),
    drc_error: Color.from_css("rgba(215, 40, 60, 0.800)"),
    drc_exclusion: Color.from_css("rgba(80, 80, 80, 0.800)"),
    drc_warning: Color.from_css("rgba(190, 130, 0, 0.800)"),
    dwgs_user: Color.from_css("rgb(110, 110, 110)"),
    eco1_user: Color.from_css("rgb(60, 140, 130)"),
    eco2_user: Color.from_css("rgb(150, 120, 20)"),
    edge_cuts: Color.from_css("rgb(90, 90, 90)"),
    f_crtyd: Color.from_css("rgb(180, 0, 180)"),
    f_fab: Color.from_css("rgb(120, 120, 120)"),
    f_mask: Color.from_css("rgba(200, 80, 230, 0.250)"),
    f_paste: Color.from_css("rgba(150, 130, 125, 0.300)"),
    f_silks: Color.from_css("rgb(38, 38, 38)"),
    footprint_text_invisible: Color.from_css("rgb(170, 170, 170)"),
    locked_shadow: Color.from_css("rgba(200, 30, 170, 0.350)"),
    margin: Color.from_css("rgb(200, 0, 160)"),
    no_connect: Color.from_css("rgb(0, 0, 132)"),
    pad_plated_hole: Color.from_css("rgb(150, 130, 0)"),
    pad_through_hole: Color.from_css("rgb(180, 140, 30)"),
    non_plated_hole: Color.from_css("rgb(0, 140, 160)"),
    ratsnest: Color.from_css("rgba(60, 60, 60, 0.600)"),
    user_1: Color.from_css("rgb(110, 110, 110)"),
    user_5: Color.from_css("rgb(110, 110, 110)"),
    via_blind_buried: Color.from_css("rgb(150, 120, 20)"),
    via_hole: Color.from_css("rgb(180, 140, 30)"),
    via_micro: Color.from_css("rgb(0, 110, 110)"),
    via_through: Color.from_css("rgb(120, 120, 120)"),
    worksheet: Color.from_css("rgb(132, 0, 0)"),
};

const theme: Theme = {
    name: "kicad-light",
    friendly_name: "KiCad Light",
    board,
    schematic: {
        ...kicad_default.schematic,
    },
    three_d: {
        background: "#F1F1F1",
    },
};

export default theme;
