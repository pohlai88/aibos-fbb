import { BFFStandaloneServer } from './server.js';

// Development configuration
const config = {
    server: {
        port: 3001,
        host: '0.0.0.0',
        cors: {
            origins: ['*'],
            credentials: false
        },
        compression: true,
        requestTimeout: 30000
    },
    security: {
        allowedResources: new Set(['Customer', 'Item', 'Sales Order']),
        allowedMethods: new Set(['frappe.client.get_value', 'frappe.client.get_list']),
        maxQueryParams: 20,
        maxPayloadSize: 10 * 1024 * 1024,
        trustedOrigins: ['*']
    },
    resilience: {
        circuitBreaker: {
            erp: {
                failureThreshold: 5,
                recoveryTimeout: 30000,
                monitoringPeriod: 60000,
                minimumRequestThreshold: 10
            }
        },
        rateLimit: {
            'api/erp/resource': {
                capacity: 100,
                refillRate: 10,
                keyGenerator: (req: Request) => req.headers.get('x-forwarded-for') || 'dev'
            }
        },
        bulkhead: {
            erp: {
                maxConcurrent: 50,
                maxQueue: 100,
                timeout: 10000
            }
        },
        retry: {
            maxAttempts: 3,
            baseDelay: 1000,
            maxDelay: 10000,
            jitter: true
        }
    },
    observability: {
        logging: {
            level: 'debug',
            format: 'pretty' as const
        },
        metrics: {
            enabled: true,
            path: '/metrics',
            defaultLabels: {
                service: 'bff-standalone-dev',
                version: '1.0.0',
                environment: 'development'
            }
        },
        tracing: {
            enabled: false,
            serviceName: 'bff-standalone'
        }
    },
    integrations: {
        erp: {
            baseUrl: process.env['ERP_BASE_URL'] || 'http://localhost:8000',
            apiKey: process.env['ERP_API_KEY'] || 'dev-key',
            apiSecret: process.env['ERP_API_SECRET'] || 'dev-secret',
            timeout: 10000
        },
        redis: {
            url: process.env['REDIS_URL'] // Optional in development
        }
    }
} as any; // Type assertion for development config

async function startDevelopmentServer() {
    const server = new BFFStandaloneServer(config);
    await server.start(3001);
}

startDevelopmentServer().catch(console.error);
