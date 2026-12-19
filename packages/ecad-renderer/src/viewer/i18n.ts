import { en, zh } from "./locales";

export type Locale = "zh_CN" | "en";
export const DEFAULT_LOCALE: Locale = "zh_CN";

export function currentLocale(): Locale {
    return typeof document !== "undefined" &&
        document.documentElement?.lang.toLowerCase().startsWith("en")
        ? "en"
        : DEFAULT_LOCALE;
}

export function t(
    key: keyof typeof zh,
    params?: Record<string, unknown>,
): string {
    const template = currentLocale() === "en" ? en[key] : zh[key];
    return template.replace(/\{([A-Za-z][\w.-]*)\}/gu, (match, name: string) =>
        params?.[name] === undefined ? match : String(params[name]),
    );
}

type Listener = () => void;
const listeners = new Set<Listener>();
let observing = false;

function notify(): void {
    for (const listener of [...listeners]) listener();
}

function observeDocument(): void {
    if (
        observing ||
        typeof document === "undefined" ||
        typeof MutationObserver === "undefined"
    )
        return;
    observing = true;
    const observer = new MutationObserver(notify);
    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["lang"],
    });
}

/** Subscribe to `<html lang>` changes. Used by React's `useSyncExternalStore`. */
export function subscribeLocale(listener: Listener): () => void {
    listeners.add(listener);
    observeDocument();
    return () => {
        listeners.delete(listener);
    };
}
