import http from 'node:http';

export interface MockERPConfig {
    latencyMs?: number;
    failureRate?: number; // 0.0 to 1.0
    slowResponseRate?: number; // 0.0 to 1.0
}

export class MockERPServer {
    private server?: http.Server;
    private port = 0;
    private config: MockERPConfig = {};
    private responses: Map<string, any> = new Map();

    async start(port: number, config: MockERPConfig = {}): Promise<void> {
        this.port = port;
        this.config = config;
        this.setupDefaultResponses();

        return new Promise((resolve) => {
            this.server = http.createServer((req, res) => {
                this.handleRequest(req, res);
            });

            this.server.listen(port, () => {
                console.log(`🧪 Mock ERP server started on port ${port}`);
                resolve();
            });
        });
    }

    async stop(): Promise<void> {
        return new Promise((resolve) => {
            if (this.server) {
                this.server.close(() => {
                    console.log('🧪 Mock ERP server stopped');
                    resolve();
                });
            } else {
                resolve();
            }
        });
    }

    private setupDefaultResponses(): void {
        // Customer doctype responses
        this.mockResourceList('Customer', {
            data: [
                { name: 'CUST-001', customer_name: 'Acme Corp', customer_group: 'Commercial' },
                { name: 'CUST-002', customer_name: 'Beta Inc', customer_group: 'Retail' },
                { name: 'CUST-003', customer_name: 'Gamma Ltd', customer_group: 'Enterprise' }
            ],
            total: 3
        });

        // Item doctype responses
        this.mockResourceList('Item', {
            data: [
                { name: 'ITEM-001', item_name: 'Widget A', item_group: 'Products' },
                { name: 'ITEM-002', item_name: 'Widget B', item_group: 'Products' }
            ],
            total: 2
        });

        // Address doctype responses
        this.mockResourceList('Address', {
            data: [
                { name: 'ADDR-001', address_line1: '123 Main St', city: 'New York' }
            ],
            total: 1
        });

        // Contact doctype responses
        this.mockResourceList('Contact', {
            data: [
                { name: 'CONT-001', first_name: 'John', last_name: 'Doe', email_id: 'john@example.com' }
            ],
            total: 1
        });

        // Sales Order doctype responses
        this.mockResourceList('Sales Order', {
            data: [
                { name: 'SO-001', customer: 'CUST-001', grand_total: 1000.00, status: 'Draft' }
            ],
            total: 1
        });

        // Method call responses
        this.mockMethodCall('frappe.client.get_value', {
            message: 'Acme Corp'
        });

        this.mockMethodCall('frappe.client.get_list', {
            message: [
                { name: 'CUST-001', customer_name: 'Acme Corp' }
            ]
        });

        // Ping endpoint
        this.mockMethodCall('ping', { message: 'pong' });
    }

    mockResourceList(doctype: string, response: any): void {
        this.responses.set(`GET /api/resource/${doctype}`, response);
    }

    mockMethodCall(method: string, response: any): void {
        this.responses.set(`POST /api/method/${method}`, response);
    }

    mockFailure(doctype: string, status: number, message: string): void {
        this.responses.set(`GET /api/resource/${doctype}`, {
            _error: true,
            status,
            exc: message
        });
    }

    setLatency(ms: number): void {
        this.config.latencyMs = ms;
    }

    setFailureRate(rate: number): void {
        this.config.failureRate = Math.max(0, Math.min(1, rate));
    }

    reset(): void {
        this.responses.clear();
        this.config = {};
        this.setupDefaultResponses();
    }

    get url(): string {
        return `http://localhost:${this.port}`;
    }

    private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        const { method, url } = req;
        const path = url?.split('?')[0] ?? '';
        const key = `${method} ${path}`;

        // Apply latency if configured
        if (this.config.latencyMs && this.config.latencyMs > 0) {
            await new Promise(resolve => setTimeout(resolve, this.config.latencyMs));
        }

        // Apply failure rate if configured
        if (this.config.failureRate && Math.random() < this.config.failureRate) {
            res.writeHead(500, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ exc: 'Simulated failure' }));
            return;
        }

        // Apply slow response rate if configured
        if (this.config.slowResponseRate && Math.random() < this.config.slowResponseRate) {
            await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay
        }

        // Find matching response
        const response = this.responses.get(key);

        if (!response) {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ exc: `Endpoint ${key} not mocked` }));
            return;
        }

        // Handle error responses
        if (response._error) {
            res.writeHead(response.status, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ exc: response.exc }));
            return;
        }

        // Generate ETag for caching tests
        const body = JSON.stringify(response);
        const etag = `"w-${Buffer.byteLength(body).toString(16)}"`;

        // Handle conditional requests
        const ifNoneMatch = req.headers['if-none-match'];
        if (ifNoneMatch === etag) {
            res.writeHead(304, { etag });
            res.end();
            return;
        }

        // Normal successful response
        res.writeHead(200, {
            'content-type': 'application/json',
            'etag': etag,
            'cache-control': 'public, max-age=300'
        });
        res.end(body);
    }
}
