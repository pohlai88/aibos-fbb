import type { IntegrationsConfig, KVStore } from '@aibos/bff-types';
import { CircuitBreaker } from '../resilience/circuitBreaker.js';
import { isSafeUpstream } from '../security/urlGuard.js';
import { sanitizeOutboundHeaders } from '../security/headers.js';
import { getERPBaseUrl } from '../utils/runtimeConfig.js';

export interface ERPResponse<T = unknown> {
    message?: T;
    data?: T;
    exc?: string;
    exc_type?: string;
    _server_messages?: string;
}

export interface ERPListResponse {
    data: Array<Record<string, unknown>>;
    total?: number;
    has_next_page?: boolean;
    next_cursor?: string;
}

export class ERPClientError extends Error {
    constructor(
        message: string,
        public statusCode: number,
        public erpError?: string,
        public details?: unknown
    ) {
        super(message);
        this.name = 'ERPClientError';
    }
}

export class ERPClient {
    private baseUrl: string;
    private apiKey: string;
    private apiSecret: string;
    private timeout: number;
    private breaker: CircuitBreaker;

    constructor(config: IntegrationsConfig['erp'], kv: KVStore) {
        const rawBase = config?.baseUrl ??
            process.env['ERP_BASE_URL'] ??
            'http://localhost:8000';
        if (!rawBase) {
            throw new Error('ERPClient: baseUrl is required');
        }
        this.baseUrl = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
        this.apiKey = config.apiKey;
        this.apiSecret = config.apiSecret;
        const t = config.timeout ?? Number(process.env['ERP_TIMEOUT_MS'] ?? 10000);
        this.timeout = Number.isFinite(t) && t > 0 ? t : 10000;

        // Initialize circuit breaker for ERP
        this.breaker = new CircuitBreaker(kv, 'erp', {
            failureThreshold: Number(process.env['BFF_BREAKER_FAILURE_THRESHOLD'] ?? 5),
            recoveryTimeout: Number(process.env['BFF_BREAKER_RESET_TIMEOUT_MS'] ?? 30000),
            monitoringPeriod: 60000,
            minimumRequestThreshold: 1
        });
    }

    async getBreakerState() {
        return await this.breaker.getState();
    }

    async getResourceList(params: {
        doctype: string;
        fields?: string[];
        filters?: Record<string, unknown>;
        limit?: number;
        orderBy?: string;
        offset?: string;
    }): Promise<ERPListResponse> {
        const url = new URL(`${this.baseUrl}/api/resource/${encodeURIComponent(params.doctype)}`);

        // Build query parameters
        if (params.fields) {
            url.searchParams.set('fields', JSON.stringify(params.fields));
        }
        if (params.filters) {
            url.searchParams.set('filters', JSON.stringify(params.filters));
        }
        if (params.limit) {
            url.searchParams.set('limit_page_length', params.limit.toString());
        }
        if (params.orderBy) {
            url.searchParams.set('order_by', params.orderBy);
        }
        if (params.offset) {
            url.searchParams.set('limit_start', params.offset);
        }

        // SSRF protection
        const baseURL = new URL(this.baseUrl);
        const ssrfConfig = {
            allowedHosts: [baseURL.hostname],
            allowedPorts: [80, 443, 8000, 8080, 8443, 8001], // Include test port
            allowPrivateNetworks: process.env['NODE_ENV'] === 'test' || baseURL.hostname === 'localhost'
        };

        if (!isSafeUpstream(url.toString(), ssrfConfig)) {
            throw new ERPClientError('SSRF_BLOCKED: Upstream URL not allowed', 400, 'SSRF_BLOCKED');
        }

        try {
            const response = await this.breaker.execute(async () => {
                const headers = sanitizeOutboundHeaders({
                    'Authorization': `token ${this.apiKey}:${this.apiSecret}`,
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'User-Agent': 'AI-BOS-BFF/1.0.0'
                });

                return await fetch(url.toString(), {
                    method: 'GET',
                    headers,
                    signal: AbortSignal.timeout(this.timeout)
                });
            });

            if (!response.ok) {
                const errorText = await response.text();
                let errorData: any = {};

                try {
                    errorData = JSON.parse(errorText);
                } catch {
                    errorData = { message: errorText };
                }

                throw new ERPClientError(
                    `ERP request failed: ${response.status}`,
                    response.status,
                    errorData.exc || errorData.message,
                    errorData
                );
            }

            const responseText = await response.text();
            const data: ERPResponse<ERPListResponse> = JSON.parse(responseText);

            // Handle ERP error responses (200 status but with exc field)
            if (data.exc) {
                throw new ERPClientError(
                    `ERP error: ${data.exc}`,
                    500,
                    data.exc,
                    data
                );
            }

            return data.data || data.message || { data: [] };

        } catch (error) {
            if (error instanceof ERPClientError) {
                throw error;
            }

            if (error instanceof Error && error.name === 'AbortError') {
                throw new ERPClientError('Request timeout', 504, 'Timeout', { timeout: this.timeout });
            }

            throw new ERPClientError(
                'Network error',
                502,
                error instanceof Error ? error.message : 'Unknown error',
                error
            );
        }
    }

    async callMethod(params: {
        method: string;
        args?: Record<string, unknown>;
    }): Promise<unknown> {
        const url = `${this.baseUrl}/api/method/${encodeURIComponent(params.method)}`;

        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Authorization': `token ${this.apiKey}:${this.apiSecret}`,
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'User-Agent': 'AI-BOS-BFF/1.0.0'
                },
                body: JSON.stringify(params.args || {}),
                signal: AbortSignal.timeout(this.timeout)
            });

            if (!response.ok) {
                const errorText = await response.text();
                let errorData: any = {};

                try {
                    errorData = JSON.parse(errorText);
                } catch {
                    errorData = { message: errorText };
                }

                throw new ERPClientError(
                    `ERP method call failed: ${response.status}`,
                    response.status,
                    errorData.exc || errorData.message,
                    errorData
                );
            }

            const data: ERPResponse = await response.json() as ERPResponse;

            // Handle ERP error responses
            if (data.exc) {
                throw new ERPClientError(
                    `ERP method error: ${data.exc}`,
                    500,
                    data.exc,
                    data
                );
            }

            return data.message || data.data;

        } catch (error) {
            if (error instanceof ERPClientError) {
                throw error;
            }

            if (error instanceof Error && error.name === 'AbortError') {
                throw new ERPClientError('Method call timeout', 504, 'Timeout', { timeout: this.timeout });
            }

            throw new ERPClientError(
                'Network error',
                502,
                error instanceof Error ? error.message : 'Unknown error',
                error
            );
        }
    }

    async ping(): Promise<boolean> {
        try {
            const response = await fetch(`${this.baseUrl}/api/method/ping`, {
                method: 'GET',
                headers: {
                    'Authorization': `token ${this.apiKey}:${this.apiSecret}`,
                    'Accept': 'application/json'
                },
                signal: AbortSignal.timeout(5000) // Shorter timeout for health checks
            });

            return response.ok;
        } catch {
            return false;
        }
    }

    async uploadFile(file: File | Blob, options: {
        path?: string;
        fields?: Record<string, string>;
        headers?: Record<string, string>;
    } = {}): Promise<{ file_url: string; file_name: string }> {
        const form = new FormData();
        const name = (file as File).name ?? 'upload.bin';
        form.set('file', file, name);

        // Default ERPNext upload fields
        const fields = { is_private: '1', ...(options.fields ?? {}) };
        for (const [k, v] of Object.entries(fields)) {
            form.set(k, v);
        }

        const url = `${this.baseUrl}${options.path ?? '/api/method/upload_file'}`;

        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Authorization': `token ${this.apiKey}:${this.apiSecret}`,
                    'User-Agent': 'AI-BOS-BFF/1.0.0',
                    ...(options.headers ?? {})
                    // Note: Do NOT set content-type for multipart, browser sets boundary
                },
                body: form,
                signal: AbortSignal.timeout(this.timeout * 2) // Double timeout for uploads
            });

            if (!response.ok) {
                const errorText = await response.text();
                let errorData: any = {};

                try {
                    errorData = JSON.parse(errorText);
                } catch {
                    errorData = { message: errorText };
                }

                throw new ERPClientError(
                    `File upload failed: ${response.status}`,
                    response.status,
                    errorData.exc || errorData.message,
                    errorData
                );
            }

            const data = await response.json() as ERPResponse<{ file_url: string; file_name: string }>;

            // Handle ERP error responses
            if (data.exc) {
                throw new ERPClientError(
                    `Upload error: ${data.exc}`,
                    500,
                    data.exc,
                    data
                );
            }

            return data.message || data.data || { file_url: `/files/${name}`, file_name: name };

        } catch (error) {
            if (error instanceof ERPClientError) {
                throw error;
            }

            if (error instanceof Error && error.name === 'AbortError') {
                throw new ERPClientError('Upload timeout', 504, 'Timeout', { timeout: this.timeout });
            }

            throw new ERPClientError(
                'Upload network error',
                502,
                error instanceof Error ? error.message : 'Unknown error',
                error
            );
        }
    }

    // Getter methods for upload handler
    getBaseUrl(): string {
        return this.baseUrl;
    }

    getApiKey(): string {
        return this.apiKey;
    }

    getApiSecret(): string {
        return this.apiSecret;
    }
}
