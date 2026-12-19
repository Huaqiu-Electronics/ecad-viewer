export async function waitForLayout(
    container: HTMLElement,
    signal: AbortSignal,
): Promise<void> {
    const measurable = (): boolean =>
        container.clientWidth > 0 && container.clientHeight > 0;
    if (measurable()) return;
    await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error): void => {
            if (settled) return;
            settled = true;
            observer?.disconnect();
            signal.removeEventListener("abort", onAbort);
            if (error === undefined) resolve();
            else reject(error);
        };
        const onAbort = (): void => {
            finish(new DOMException("render abandoned", "AbortError"));
        };
        const observer =
            typeof ResizeObserver === "undefined"
                ? undefined
                : new ResizeObserver(() => {
                      if (measurable()) finish();
                  });
        observer?.observe(container);
        if (signal.aborted) {
            finish(new DOMException("render abandoned", "AbortError"));
            return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        // A tab that mounts while the pane is animating in has no box in the first
        // frame but does in the next; the observer alone would wait for a change.
        requestAnimationFrame(() => {
            if (measurable()) finish();
        });
    });
}
