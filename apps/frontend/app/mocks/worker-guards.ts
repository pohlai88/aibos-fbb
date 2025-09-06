export function ensureMswReady() {
    if (typeof window === 'undefined') return Promise.resolve();
    if (!(window as any).__MSW_READY) {
        let resolveFn: (value: unknown) => void;
        const p = new Promise((r) => { resolveFn = r; });
        (window as any).__MSW_READY = { promise: p, resolve: (v?: unknown) => resolveFn(v) };
    }
    return (window as any).__MSW_READY.promise;
}