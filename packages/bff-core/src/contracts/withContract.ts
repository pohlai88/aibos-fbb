import type { ZodTypeAny, infer as Infer } from 'zod';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface Contract<I extends ZodTypeAny | undefined, O extends ZodTypeAny | undefined> {
    path: string;
    method: Method;
    /** Input schema source. If not provided, uses 'query' for GET else 'json'. */
    source?: 'json' | 'query';
    inSchema?: I;
    outSchema?: O;
}

function json(body: unknown, init?: ResponseInit) {
    const base = { 'Content-Type': 'application/json' };
    const headers = new Headers({ ...base, ...(init?.headers ?? {}) });
    return new Response(JSON.stringify(body), { status: init?.status, headers });
}

/** Wrap a handler with request/response contract checks (Zod). */
export function withContract<I extends ZodTypeAny | undefined, O extends ZodTypeAny | undefined>(
    contract: Contract<I, O>,
    handler: (req: Request, input: I extends ZodTypeAny ? Infer<I> : undefined) => Promise<Response>
) {
    const source = contract.source;
    const path = contract.path;
    const method = contract.method;

    return async (req: Request) => {
        // --- Inbound validation ---
        let input: any = undefined;
        if (contract.inSchema) {
            try {
                const src = source ?? (req.method === 'GET' ? 'query' : 'json');
                if (src === 'query') {
                    const url = new URL(req.url);
                    const obj = Object.fromEntries(url.searchParams);
                    input = contract.inSchema.parse(obj);
                } else {
                    const body = await req.json().catch(() => ({}));
                    input = contract.inSchema.parse(body);
                }
            } catch (e: any) {
                return json(
                    { error: 'bad_request', path, method, details: e?.issues ?? String(e) },
                    { status: 400 }
                );
            }
        }

        const res = await handler(req, input);

        // --- Outbound validation ---
        if (contract.outSchema) {
            try {
                const clone = res.clone();
                const data = await clone.json().catch(() => ({}));
                contract.outSchema.parse(data);
            } catch (e: any) {
                return json(
                    { error: 'contract_violation', path, method, details: e?.issues ?? String(e) },
                    { status: 500 }
                );
            }
        }
        return res;
    };
}


