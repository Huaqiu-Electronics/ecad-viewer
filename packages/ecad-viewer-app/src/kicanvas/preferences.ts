/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { listen } from "../base/events";
import { LocalStorage } from "../base/local-storage";
import type { Constructor } from "../base/types";
import type { KCUIElement } from "../kc-ui";
import type { Theme } from "../kicad";
import themes from "./themes";

export class Preferences extends EventTarget {
    public static readonly INSTANCE = new Preferences();

    private storage = new LocalStorage("kc:prefs");

    public theme: Theme = themes.default;
    public alignControlsWithKiCad: boolean = true;

    public save() {
        this.storage.set("theme", this.theme.name);
        this.storage.set("alignControlsWithKiCad", this.alignControlsWithKiCad);
        this.apply_to_document();
        this.dispatchEvent(new PreferencesChangeEvent({ preferences: this }));
    }

    public load() {
        let theme_name = this.storage.get("theme", themes.default.name);

        // URL parameters take precedence over saved preferences so that
        // `?theme=dark` / `?theme=light` always work on first load.
        const url_params = new URLSearchParams(window.location.search);
        const url_theme = url_params.get("theme");
        if (url_theme) {
            theme_name = url_theme;
        } else if (url_params.has("whitebg")) {
            const white_bg = url_params.get("whitebg");
            if (white_bg === null || white_bg === "" || white_bg === "true") {
                theme_name = "kicad-light";
            }
        }

        this.theme = themes.by_name(theme_name);
        this.alignControlsWithKiCad = this.storage.get(
            "alignControlsWithKiCad",
            false,
        );
        this.apply_to_document();
    }

    /**
     * Publish theme-derived CSS variables and broadcast the 3D theme so that
     * separately bundled renderers (e.g. 3d-viewer) stay in sync.
     */
    public apply_to_document() {
        if (typeof document === "undefined") return;

        const theme = this.theme;
        const is_dark = theme.schematic.background.grayscale.r < 0.5;
        const root = document.documentElement;

        root.style.setProperty("--canvas-bg", theme.schematic.background.to_css());
        root.style.setProperty(
            "--canvas-fg",
            is_dark ? "#f8f8f0" : "#131218",
        );
        root.style.setProperty(
            "--canvas-border",
            is_dark ? "#3a384a" : "#ddd",
        );
        root.style.setProperty(
            "--canvas-alt-bg",
            is_dark ? "#1d1c26" : "#f9f9f9",
        );
        root.style.setProperty(
            "--canvas-header-bg",
            is_dark ? "#2b2938" : "#666",
        );
        root.style.setProperty(
            "--canvas-header-fg",
            is_dark ? "#f8f8f0" : "#ffffff",
        );
        root.dataset["colorMode"] = is_dark ? "dark" : "light";

        const three_d = theme.three_d ?? {
            background: is_dark ? "#1e1d26" : "#F1F1F1",
        };
        (window as any).__ecad_three_d_theme = three_d;
        window.dispatchEvent(
            new CustomEvent("ecad:theme:change", { detail: three_d }),
        );
    }
}

Preferences.INSTANCE.load();

export type PreferencesChangeEventDetails = {
    preferences: Preferences;
};

export class PreferencesChangeEvent extends CustomEvent<PreferencesChangeEventDetails> {
    static readonly type = "kicanvas:preferences:change";

    constructor(detail: PreferencesChangeEventDetails) {
        super(PreferencesChangeEvent.type, {
            detail: detail,
            composed: true,
            bubbles: true,
        });
    }
}

/**
 * Mixin used to add provideContext and requestContext methods.
 */
export function WithPreferences<T extends Constructor<KCUIElement>>(Base: T) {
    return class WithPreferences extends Base {
        constructor(...args: any[]) {
            super(...args);

            this.addDisposable(
                listen(
                    Preferences.INSTANCE,
                    PreferencesChangeEvent.type,
                    () => {
                        this.preferenceChangeCallback(this.preferences);
                    },
                ),
            );
        }

        get preferences() {
            return Preferences.INSTANCE;
        }

        async preferenceChangeCallback(preferences: Preferences) {}
    };
}
