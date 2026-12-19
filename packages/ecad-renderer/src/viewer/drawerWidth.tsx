/**
 * 抽屉宽度的拖拽与持久化。
 *
 * 从 lite 的 `components/PanelResizeHandle.tsx` 搬过来，砍掉了「双侧面板 + 记住
 * 两套宽度」的部分：这里只有左侧抽屉，但原理图和 PCB 的面板内容宽度需求不同
 * （PCB 的层名比原理图层次树长），所以按类型各存一个宽度。
 *
 * 两个细节沿用 lite：
 *
 * - 拖拽期间用 rAF 合并写入，不是每个 pointermove 都 setState；
 * - 本地存储只在停下来 200ms 后写一次，隐私模式下写失败就静默忽略。
 */

import { useCallback, useEffect, useState } from "react";
import { t } from "./i18n";
import { useLocale } from "./use-locale";

/** 拖拽时至少给画布保留的宽度，避免抽屉把画布挤没 */
const MIN_CANVAS_WIDTH = 320;

function clamp(value: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, value));
}

function readStoredWidth(
    key: string,
    fallback: number,
    min: number,
    max: number,
): number {
    try {
        const raw = window.localStorage.getItem(key);
        const value = raw === null ? Number.NaN : Number(raw);
        return Number.isFinite(value)
            ? clamp(value, min, max)
            : clamp(fallback, min, max);
    } catch {
        return clamp(fallback, min, max);
    }
}

export interface DrawerWidth {
    width: number;
    setWidth: (next: number) => void;
    reset: () => void;
    min: number;
    max: number;
}

export function useDrawerWidth(
    storageKey: string,
    defaultWidth: number,
    min = 200,
    max = 560,
): DrawerWidth {
    const [width, setWidth] = useState(() =>
        readStoredWidth(storageKey, defaultWidth, min, max),
    );

    // 窗口变窄时把宽度夹回可用范围
    useEffect(() => {
        const onResize = () => {
            setWidth((current) =>
                clamp(
                    current,
                    min,
                    Math.min(max, window.innerWidth - MIN_CANVAS_WIDTH),
                ),
            );
        };
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, [min, max]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            try {
                window.localStorage.setItem(
                    storageKey,
                    String(Math.round(width)),
                );
            } catch {
                // 隐私模式 / 存储被禁用：宽度只在本次会话有效，不影响使用
            }
        }, 200);
        return () => window.clearTimeout(timer);
    }, [storageKey, width]);

    const reset = useCallback(() => {
        setWidth(clamp(defaultWidth, min, max));
    }, [defaultWidth, min, max]);

    return { width, setWidth, reset, min, max };
}

export interface DrawerResizeHandleProps {
    drawer: DrawerWidth;
}

/**
 * 抽屉右缘的竖向拖拽条：拖拽调整宽度，方向键微调（Shift 加速），双击复位。
 */
export function DrawerResizeHandle({ drawer }: DrawerResizeHandleProps) {
    useLocale();
    const [dragging, setDragging] = useState(false);

    const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();

        const startX = event.clientX;
        const startWidth = drawer.width;
        let pending = startWidth;
        let frame: number | null = null;

        const flush = () => {
            frame = null;
            drawer.setWidth(Math.round(pending));
        };

        const onPointerMove = (moveEvent: PointerEvent) => {
            const limit = Math.min(
                drawer.max,
                window.innerWidth - MIN_CANVAS_WIDTH,
            );
            pending = clamp(
                startWidth + (moveEvent.clientX - startX),
                drawer.min,
                limit,
            );
            if (frame === null) frame = window.requestAnimationFrame(flush);
        };

        const onPointerUp = () => {
            if (frame !== null) window.cancelAnimationFrame(frame);
            drawer.setWidth(Math.round(pending));
            setDragging(false);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerup", onPointerUp);
            window.removeEventListener("pointercancel", onPointerUp);
        };

        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerUp);
        window.addEventListener("pointercancel", onPointerUp);
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const step = event.shiftKey ? 48 : 16;
        let next: number | undefined;
        if (event.key === "ArrowLeft") next = drawer.width - step;
        else if (event.key === "ArrowRight") next = drawer.width + step;
        if (next === undefined) return;
        event.preventDefault();
        drawer.setWidth(clamp(next, drawer.min, drawer.max));
    };

    return (
        <div
            className="ecad-drawer-resize"
            data-dragging={dragging ? "true" : "false"}
            role="separator"
            aria-orientation="vertical"
            aria-label={t("ecad.resizePanel")}
            aria-valuenow={Math.round(drawer.width)}
            aria-valuemin={drawer.min}
            aria-valuemax={drawer.max}
            tabIndex={0}
            title={t("ecad.dragToResizeDoubleClick")}
            onPointerDown={onPointerDown}
            onDoubleClick={() => drawer.reset()}
            onKeyDown={onKeyDown}
        />
    );
}
