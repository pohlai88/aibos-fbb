/**
 * Compat fetch-queue helper used by legacy tests.
 * Simple recorder + optional stubbed responses.
 */
type Call = { input: RequestInfo | URL; init?: RequestInit };
type Stub = { when: (input: RequestInfo | URL, init?: RequestInit) => boolean; response: Response | (() => Response) };

export function installFetchQueue() {
    const calls: Call[] = [];
    const stubs: Stub[] = [];
    const responses: (Response | (() => Response))[] = [];
    const original = globalThis.fetch;

    globalThis.fetch = async (input: any, init?: any) => {
        calls.push({ input, init });

        // Check for pre-queued responses first
        if (responses.length > 0) {
            const response = responses.shift()!;
            return typeof response === 'function' ? response() : response;
        }

        const stub = stubs.find(s => s.when(input, init));
        if (stub) return typeof stub.response === 'function' ? (stub.response as any)() : stub.response;
        return original(input, init);
    };

    return {
        calls,
        // Legacy push method for compatibility with existing tests
        push(response: any) {
            if (typeof response === 'object' && response.status && response.body) {
                // Convert legacy format to Response object
                responses.push(new Response(JSON.stringify(response.body), {
                    status: response.status,
                    headers: { 'Content-Type': 'application/json' }
                }));
            } else if (typeof response === 'function') {
                responses.push(response);
            } else {
                responses.push(new Response(JSON.stringify(response)));
            }
        },
        stub(when: Stub['when'], response: Stub['response']) { stubs.push({ when, response }); },
        reset() {
            calls.length = 0;
            stubs.length = 0;
            responses.length = 0;
        },
        restore() { globalThis.fetch = original; }
    };
}