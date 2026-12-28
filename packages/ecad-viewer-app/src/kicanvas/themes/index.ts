/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { type Theme } from "../../kicad";
import witch_hazel from "./witch-hazel";
import kicad_default from "./kicad-default";
import kicad_light from "./kicad-light";
import kicad_dark from "./kicad-dark";

const themes = [kicad_light, kicad_dark, kicad_default, witch_hazel];
const themes_by_name = new Map(
    themes.map((v) => {
        return [v.name, v];
    }),
);

// Convenience aliases for URL parameters and saved preferences.
const aliases: Record<string, Theme> = {
    light: kicad_light,
    dark: kicad_dark,
    kicad: kicad_default,
    default: kicad_default,
    witchhazel: witch_hazel,
};

export default {
    default: kicad_light,

    by_name(name: string): Theme {
        return (
            themes_by_name.get(name) ??
            aliases[name.toLowerCase()] ??
            this.default
        );
    },

    by_mode(mode: "light" | "dark"): Theme {
        return mode === "dark" ? kicad_dark : kicad_light;
    },

    list(): Theme[] {
        return themes;
    },
};
