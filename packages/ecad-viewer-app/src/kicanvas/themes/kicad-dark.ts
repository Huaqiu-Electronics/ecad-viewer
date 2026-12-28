/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { Color } from "../../base/color";
import type { Theme } from "../../kicad/theme";
import witch_hazel from "./witch-hazel";

/**
 * Dark canvas theme: dark schematic sheet, dark PCB background and dark 3D
 * background. Based on the existing "Witch Hazel" KiCad dark color scheme,
 * with a transparent sheet background so the grid stays visible inside
 * hierarchical sheets.
 */
const theme: Theme = {
    name: "kicad-dark",
    friendly_name: "KiCad Dark",
    board: {
        ...witch_hazel.board,
        locked_shadow: Color.from_css("rgba(255, 38, 226, 0.500)"),
    },
    schematic: {
        ...witch_hazel.schematic,
        // Soft slate-violet fills so hierarchical sheet symbols and component
        // bodies read as subtle surfaces on the dark canvas instead of the
        // glaring blue inherited from KiCad Default's `note` colour.
        component_body: Color.from_css("rgb(38, 36, 50)"),
        component_outline: Color.from_css("rgb(168, 152, 206)"),
        note: Color.from_css("rgb(196, 198, 210)"),
        sheet: Color.from_css("rgb(146, 128, 186)"),
        sheet_background: Color.from_css("rgb(30, 29, 40)"),
    },
    three_d: {
        background: "#1e1d26",
        background_top: "rgb(58, 56, 72)",
        background_bottom: "rgb(24, 23, 30)",
    },
};

export default theme;
