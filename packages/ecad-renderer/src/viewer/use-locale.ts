import { useSyncExternalStore } from "react";
import {
    currentLocale,
    DEFAULT_LOCALE,
    subscribeLocale,
    type Locale,
} from "./i18n";

/** Re-render a panel when DSH switches `<html lang>`. */
export function useLocale(): Locale {
    return useSyncExternalStore(
        subscribeLocale,
        currentLocale,
        () => DEFAULT_LOCALE,
    );
}
