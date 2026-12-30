import type { DesignURLs } from "./design_urls";

type PAGES = "sch" | "pcb" | "3d" | "bom" | "full" | "design_block";

declare global {
    // Note the capital "W"
    interface Window {
        is_module_lib?: boolean;
        zip_url?: string;
        ai_url?: string;
        app?: PAGES;
        default_page?: PAGES;
        design_urls?: DesignURLs;
        hide_header?: boolean;
        white_bg?: boolean;
    }
}

const urlParams = new URLSearchParams(window.location.search);

export const load_ecad_viewer_conf = () => {
    for (const key of [
        "zip-url",
        "ai-url",
        "is-module-lib",
        "app",
        "default-page",
        "hide-header",
    ]) {
        const value = urlParams.get(key);
        if (value) {
            // Replace all "-" with "_" to match the window variable names.
            const var_name = key.replace(/-/g, "_");
            // @ts-expect-error 7015
            window[var_name] = value;
        }
    }

    const whiteBg = urlParams.get("whitebg");
    if (whiteBg !== null) {
        window.white_bg = whiteBg === "true" || whiteBg === "";
    }

    const base64_encoded_design_urls = urlParams.get("design_urls");

    if (base64_encoded_design_urls) {
        try {
            const json_str = atob(base64_encoded_design_urls);
            window.design_urls = JSON.parse(json_str);
        } catch (e) {
            console.error(e);
        }
    }
};

export const is_showing_design_block = () => window.app === "design_block";
