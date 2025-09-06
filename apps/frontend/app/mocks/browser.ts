export async function startMsw() {
    const { setupWorker } = await import('msw/browser');
    const { handlers } = await import('../../../../tests/msw/handlers'); // adjust path
    const worker = setupWorker(...handlers);

    await worker.start({
        onUnhandledRequest: 'bypass',
        serviceWorker: { url: '/mockServiceWorker.js' },
    });
    (window as any).__MSW_READY?.resolve?.();
}