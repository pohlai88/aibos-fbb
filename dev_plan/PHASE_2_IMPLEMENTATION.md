# AI-BOS BFF Phase 2: Core Implementation v1.0.0
*Complete ERP Integration and Business Logic Implementation*

## Phase 2 Overview (Weeks 3-4)

### Goals
- Complete ERP client integration with robust error handling
- Implement all resource and method handlers
- Add secure file upload functionality
- Integrate distributed storage (Redis)
- Add comprehensive caching layer

## Sprint 2.1: ERP Integration & Core Handlers (Week 3)

### Day 1-2: ERP Client Implementation

#### Step 2.1.1: Create ERP Client
```bash
cd packages/bff-core

# Add ERP client dependencies
cat >> package.json << 'EOF'
  "dependencies": {
    "@aibos/bff-types": "workspace:*",
    "file-type": "^18.7.0",
    "pino": "^8.16.2",
    "prom-client": "^15.1.0",
    "zod": "^3.22.4",
    "node-fetch": "^3.3.2",
    "form-data": "^4.0.0"
  }
EOF

mkdir -p src/integrations

cat > src/integrations/erpClient.ts << 'EOF'
import type { IntegrationsConfig } from '@aibos/bff-types';
import { StructuredLogger } from '../observability/logger';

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
  private logger: StructuredLogger;

  constructor(config: IntegrationsConfig['erp'], logger: StructuredLogger) {
    this.baseUrl = config.baseUrl.endsWith('/') 
      ? config.baseUrl.slice(0, -1) 
      : config.baseUrl;
    this.apiKey = config.apiKey;
    this.apiSecret = config.apiSecret;
    this.timeout = config.timeout;
    this.logger = logger;
  }

  async getResourceList(params: {
    doctype: string;
    fields?: string[];
    filters?: Record<string, unknown>;
    limit?: number;
    orderBy?: string;
    offset?: string;
  }): Promise<ERPListResponse> {
    const requestId = `erp-list-${Date.now()}`;
    
    this.logger.debug('ERP resource list request', {
      requestId,
      operation: 'getResourceList',
      doctype: params.doctype,
      limit: params.limit
    });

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

    const startTime = Date.now();
    
    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          'Authorization': `token ${this.apiKey}:${this.apiSecret}`,
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'AI-BOS-BFF/1.0.0'
        },
        signal: AbortSignal.timeout(this.timeout)
      });

      const duration = Date.now() - startTime;
      
      if (!response.ok) {
        const errorText = await response.text();
        let errorData: any = {};
        
        try {
          errorData = JSON.parse(errorText);
        } catch {
          errorData = { message: errorText };
        }

        this.logger.error('ERP request failed', new Error(`HTTP ${response.status}`), {
          requestId,
          operation: 'getResourceList',
          statusCode: response.status,
          duration,
          erpError: errorData.exc || errorData.message
        });

        throw new ERPClientError(
          `ERP request failed: ${response.status}`,
          response.status,
          errorData.exc || errorData.message,
          errorData
        );
      }

      const responseText = await response.text();
      const data: ERPResponse<ERPListResponse> = JSON.parse(responseText);

      this.logger.info('ERP request successful', {
        requestId,
        operation: 'getResourceList',
        duration,
        itemCount: data.data?.data?.length || 0
      });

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
      const duration = Date.now() - startTime;
      
      if (error instanceof ERPClientError) {
        throw error;
      }

      if (error.name === 'AbortError') {
        this.logger.error('ERP request timeout', error as Error, {
          requestId,
          operation: 'getResourceList',
          duration,
          timeout: this.timeout
        });
        throw new ERPClientError('Request timeout', 504, 'Timeout', { timeout: this.timeout });
      }

      this.logger.error('ERP request error', error as Error, {
        requestId,
        operation: 'getResourceList',
        duration
      });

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
    const requestId = `erp-method-${Date.now()}`;
    
    this.logger.debug('ERP method call request', {
      requestId,
      operation: 'callMethod',
      method: params.method
    });

    const url = `${this.baseUrl}/api/method/${encodeURIComponent(params.method)}`;
    const startTime = Date.now();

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

      const duration = Date.now() - startTime;

      if (!response.ok) {
        const errorText = await response.text();
        let errorData: any = {};
        
        try {
          errorData = JSON.parse(errorText);
        } catch {
          errorData = { message: errorText };
        }

        this.logger.error('ERP method call failed', new Error(`HTTP ${response.status}`), {
          requestId,
          operation: 'callMethod',
          method: params.method,
          statusCode: response.status,
          duration,
          erpError: errorData.exc || errorData.message
        });

        throw new ERPClientError(
          `ERP method call failed: ${response.status}`,
          response.status,
          errorData.exc || errorData.message,
          errorData
        );
      }

      const responseText = await response.text();
      const data: ERPResponse = JSON.parse(responseText);

      this.logger.info('ERP method call successful', {
        requestId,
        operation: 'callMethod',
        method: params.method,
        duration
      });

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
      const duration = Date.now() - startTime;
      
      if (error instanceof ERPClientError) {
        throw error;
      }

      if (error.name === 'AbortError') {
        this.logger.error('ERP method call timeout', error as Error, {
          requestId,
          operation: 'callMethod',
          method: params.method,
          duration,
          timeout: this.timeout
        });
        throw new ERPClientError('Method call timeout', 504, 'Timeout', { timeout: this.timeout });
      }

      this.logger.error('ERP method call error', error as Error, {
        requestId,
        operation: 'callMethod',
        method: params.method,
        duration
      });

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

  async uploadFile(params: {
    file: Buffer;
    filename: string;
    doctype?: string;
    docname?: string;
    fieldname?: string;
  }): Promise<{ file_url: string; file_name: string }> {
    const requestId = `erp-upload-${Date.now()}`;
    
    this.logger.debug('ERP file upload request', {
      requestId,
      operation: 'uploadFile',
      filename: params.filename,
      size: params.file.length
    });

    const FormData = (await import('form-data')).default;
    const form = new FormData();
    
    form.append('file', params.file, params.filename);
    if (params.doctype) form.append('doctype', params.doctype);
    if (params.docname) form.append('docname', params.docname);
    if (params.fieldname) form.append('fieldname', params.fieldname);

    const startTime = Date.now();

    try {
      const response = await fetch(`${this.baseUrl}/api/method/upload_file`, {
        method: 'POST',
        headers: {
          'Authorization': `token ${this.apiKey}:${this.apiSecret}`,
          ...form.getHeaders()
        },
        body: form as any,
        signal: AbortSignal.timeout(this.timeout * 2) // Double timeout for uploads
      });

      const duration = Date.now() - startTime;

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error('ERP file upload failed', new Error(`HTTP ${response.status}`), {
          requestId,
          operation: 'uploadFile',
          statusCode: response.status,
          duration,
          filename: params.filename
        });

        throw new ERPClientError(
          `File upload failed: ${response.status}`,
          response.status,
          errorText
        );
      }

      const data: ERPResponse<{ file_url: string; file_name: string }> = await response.json();

      this.logger.info('ERP file upload successful', {
        requestId,
        operation: 'uploadFile',
        duration,
        filename: params.filename,
        fileUrl: data.message?.file_url
      });

      if (data.exc) {
        throw new ERPClientError(
          `Upload error: ${data.exc}`,
          500,
          data.exc,
          data
        );
      }

      return data.message || data.data || { file_url: '', file_name: params.filename };

    } catch (error) {
      const duration = Date.now() - startTime;
      
      if (error instanceof ERPClientError) {
        throw error;
      }

      this.logger.error('ERP file upload error', error as Error, {
        requestId,
        operation: 'uploadFile',
        duration,
        filename: params.filename
      });

      throw new ERPClientError(
        'Upload network error',
        502,
        error instanceof Error ? error.message : 'Unknown error',
        error
      );
    }
  }
}
EOF

# Update index.ts to export ERP client
cat >> src/index.ts << 'EOF'
export * from './integrations/erpClient';
EOF

cd ../..
```

#### Step 2.1.2: Create KV Store Implementations
```bash
cd packages/bff-core

mkdir -p src/storage

cat > src/storage/kvStore.ts << 'EOF'
import type { KVStore } from '@aibos/bff-types';

export class MemoryKVStore implements KVStore {
  private store = new Map<string, { value: string; expires?: number }>();
  private cleanupInterval: NodeJS.Timeout;

  constructor() {
    // Clean up expired entries every 5 minutes
    this.cleanupInterval = setInterval(() => {
      this.cleanup();
    }, 5 * 60 * 1000);
  }

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    
    if (!entry) {
      return null;
    }

    if (entry.expires && Date.now() > entry.expires) {
      this.store.delete(key);
      return null;
    }

    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const expires = ttlSeconds ? Date.now() + (ttlSeconds * 1000) : undefined;
    this.store.set(key, { value, expires });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async increment(key: string, ttlSeconds?: number): Promise<number> {
    const current = await this.get(key);
    const newValue = (parseInt(current || '0', 10) + 1).toString();
    await this.set(key, newValue, ttlSeconds);
    return parseInt(newValue, 10);
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (entry.expires && now > entry.expires) {
        this.store.delete(key);
      }
    }
  }

  destroy(): void {
    clearInterval(this.cleanupInterval);
    this.store.clear();
  }
}

export class RedisKVStore implements KVStore {
  private redis: any; // Redis client
  
  constructor(redisClient: any) {
    this.redis = redisClient;
  }

  async get(key: string): Promise<string | null> {
    try {
      return await this.redis.get(key);
    } catch (error) {
      console.error('Redis GET error:', error);
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    try {
      if (ttlSeconds) {
        await this.redis.setEx(key, ttlSeconds, value);
      } else {
        await this.redis.set(key, value);
      }
    } catch (error) {
      console.error('Redis SET error:', error);
      throw new Error('Redis operation failed');
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch (error) {
      console.error('Redis DEL error:', error);
      throw new Error('Redis operation failed');
    }
  }

  async increment(key: string, ttlSeconds?: number): Promise<number> {
    try {
      const value = await this.redis.incr(key);
      if (ttlSeconds) {
        await this.redis.expire(key, ttlSeconds);
      }
      return value;
    } catch (error) {
      console.error('Redis INCR error:', error);
      throw new Error('Redis operation failed');
    }
  }
}

export function createKVStore(config: { redis?: { url?: string } }): KVStore {
  if (config.redis?.url) {
    // Dynamic import for Redis client
    return import('redis').then(({ createClient }) => {
      const client = createClient({ url: config.redis!.url });
      client.connect().catch(console.error);
      return new RedisKVStore(client);
    }).catch(() => {
      console.warn('Redis connection failed, falling back to memory store');
      return new MemoryKVStore();
    }) as any; // Type assertion for simplicity
  }
  
  return new MemoryKVStore();
}
EOF

# Update index.ts
cat >> src/index.ts << 'EOF'
export * from './storage/kvStore';
EOF

cd ../..
```

### Day 3-4: Complete Request Handlers

#### Step 2.1.3: Implement Resource Handler
```bash
cd packages/bff-core

cat > src/handlers/resourceHandler.ts << 'EOF'
import type { 
  ResourceListRequest, 
  ResourceListResponse, 
  BFFConfig,
  KVStore 
} from '@aibos/bff-types';
import { 
  createSuccessEnvelope, 
  createErrorEnvelope,
  createJSONResponse,
  getHttpStatusFromErrorCode 
} from '../contracts/envelope';
import { SecurityValidator } from '../security/validator';
import { ERPClient, ERPClientError } from '../integrations/erpClient';
import { CircuitBreaker } from '../resilience/circuitBreaker';
import { TokenBucketRateLimiter } from '../resilience/rateLimiter';
import { StructuredLogger } from '../observability/logger';
import { ResourceListRequestSchema } from '@aibos/bff-types';

export interface RequestContext {
  requestId: string;
  userId?: string;
  tenantId?: string;
  userAgent?: string;
  clientIp?: string;
}

export class ResourceHandler {
  private security: SecurityValidator;
  private erpClient: ERPClient;
  private circuitBreaker: CircuitBreaker;
  private rateLimiter: TokenBucketRateLimiter;
  private logger: StructuredLogger;
  private kv: KVStore;

  constructor(config: BFFConfig, kv: KVStore, logger: StructuredLogger) {
    this.security = new SecurityValidator(config.security);
    this.erpClient = new ERPClient(config.integrations.erp, logger);
    this.circuitBreaker = new CircuitBreaker(kv, 'erp', config.resilience.circuitBreaker.erp);
    this.rateLimiter = new TokenBucketRateLimiter(kv, config.resilience.rateLimit['api/erp/resource']);
    this.logger = logger;
    this.kv = kv;
  }

  async handle(request: Request, context: RequestContext): Promise<Response> {
    const { requestId } = context;
    const startTime = Date.now();

    this.logger.info('Resource handler request started', {
      requestId,
      operation: 'handle_resource',
      url: request.url,
      method: request.method,
      userId: context.userId,
      tenantId: context.tenantId
    });

    try {
      // Parse request
      const resourceRequest = await this.parseRequest(request);
      
      // Security validation
      if (!this.security.validateResource(resourceRequest.resource)) {
        this.logger.warn('Resource access denied', {
          requestId,
          operation: 'security_validation',
          resource: resourceRequest.resource
        });
        
        const envelope = createErrorEnvelope(
          requestId,
          'FORBIDDEN',
          `Resource '${resourceRequest.resource}' is not allowed`
        );
        return createJSONResponse(envelope, 403);
      }

      // Rate limiting
      const rateLimitResult = await this.rateLimiter.checkLimit(request);
      if (!rateLimitResult.allowed) {
        this.logger.warn('Rate limit exceeded', {
          requestId,
          operation: 'rate_limiting',
          remaining: rateLimitResult.remaining,
          retryAfter: rateLimitResult.retryAfter
        });

        const envelope = createErrorEnvelope(
          requestId,
          'RATE_LIMITED',
          'Rate limit exceeded',
          { retryAfter: rateLimitResult.retryAfter },
          rateLimitResult.retryAfter
        );
        
        return createJSONResponse(envelope, 429, {
          'Retry-After': rateLimitResult.retryAfter?.toString() || '60',
          'X-RateLimit-Limit': this.rateLimiter.config.capacity.toString(),
          'X-RateLimit-Remaining': rateLimitResult.remaining.toString()
        });
      }

      // Check cache first
      const cacheKey = this.generateCacheKey(resourceRequest);
      const cached = await this.kv.get(cacheKey);
      
      if (cached) {
        const cachedData: ResourceListResponse = JSON.parse(cached);
        
        this.logger.info('Cache hit', {
          requestId,
          operation: 'cache_lookup',
          cacheKey
        });

        const envelope = createSuccessEnvelope(requestId, cachedData, { cache: 'HIT' });
        return createJSONResponse(envelope, 200, {
          'X-Cache': 'HIT',
          'X-RateLimit-Remaining': rateLimitResult.remaining.toString()
        });
      }

      // Execute with circuit breaker
      const erpResponse = await this.circuitBreaker.execute(async () => {
        return await this.erpClient.getResourceList({
          doctype: resourceRequest.resource,
          fields: resourceRequest.fields,
          filters: resourceRequest.filters,
          limit: resourceRequest.limit,
          orderBy: resourceRequest.orderBy,
          offset: resourceRequest.offset
        });
      });

      // Transform ERP response to our format
      const responseData: ResourceListResponse = {
        items: erpResponse.data || [],
        total: erpResponse.total,
        hasMore: erpResponse.has_next_page,
        nextOffset: erpResponse.next_cursor
      };

      // Cache the response
      await this.kv.set(cacheKey, JSON.stringify(responseData), 300); // 5 minutes

      const duration = Date.now() - startTime;
      
      this.logger.info('Resource handler request completed', {
        requestId,
        operation: 'handle_resource',
        duration,
        itemCount: responseData.items.length,
        cached: false
      });

      const envelope = createSuccessEnvelope(requestId, responseData, { 
        cache: 'MISS',
        performance: { duration, upstream: duration - 50 } // Estimate BFF overhead
      });
      
      return createJSONResponse(envelope, 200, {
        'X-Cache': 'MISS',
        'X-RateLimit-Remaining': rateLimitResult.remaining.toString()
      });

    } catch (error) {
      const duration = Date.now() - startTime;
      
      this.logger.error('Resource handler error', error as Error, {
        requestId,
        operation: 'handle_resource',
        duration
      });

      if (error instanceof ERPClientError) {
        const envelope = createErrorEnvelope(
          requestId,
          'UPSTREAM_ERROR',
          error.message,
          { 
            statusCode: error.statusCode,
            erpError: error.erpError,
            details: error.details 
          }
        );
        return createJSONResponse(envelope, error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 502);
      }

      const envelope = createErrorEnvelope(
        requestId,
        'INTERNAL_ERROR',
        'Internal server error'
      );
      return createJSONResponse(envelope, 500);
    }
  }

  private async parseRequest(request: Request): Promise<{
    resource: string;
    fields?: string[];
    filters?: Record<string, unknown>;
    limit?: number;
    orderBy?: string;
    offset?: string;
  }> {
    const url = new URL(request.url);
    const pathParts = url.pathname.split('/').filter(Boolean);

    // Extract resource from path: /api/erp/resource/{resource}
    if (pathParts.length < 4 || pathParts[2] !== 'resource') {
      throw new Error('Invalid resource path');
    }

    const resource = decodeURIComponent(pathParts[3]);
    const queryParams = Object.fromEntries(url.searchParams);

    // Validate query parameters using Zod
    const validatedParams = ResourceListRequestSchema.parse(queryParams);

    return {
      resource,
      fields: validatedParams.fields,
      filters: validatedParams.filters,
      limit: validatedParams.limit,
      orderBy: validatedParams.orderBy,
      offset: validatedParams.offset
    };
  }

  private generateCacheKey(request: {
    resource: string;
    fields?: string[];
    filters?: Record<string, unknown>;
    limit?: number;
    orderBy?: string;
    offset?: string;
  }): string {
    const keyParts = [
      'resource',
      request.resource,
      request.fields ? JSON.stringify(request.fields.sort()) : '',
      request.filters ? JSON.stringify(request.filters) : '',
      request.limit?.toString() || '',
      request.orderBy || '',
      request.offset || ''
    ];

    return keyParts.filter(Boolean).join(':');
  }
}
EOF

cd ../..
```

#### Step 2.1.4: Implement Method Handler
```bash
cd packages/bff-core

cat > src/handlers/methodHandler.ts << 'EOF'
import type { MethodRequest, BFFConfig, KVStore } from '@aibos/bff-types';
import { 
  createSuccessEnvelope, 
  createErrorEnvelope,
  createJSONResponse 
} from '../contracts/envelope';
import { SecurityValidator } from '../security/validator';
import { ERPClient, ERPClientError } from '../integrations/erpClient';
import { CircuitBreaker } from '../resilience/circuitBreaker';
import { TokenBucketRateLimiter } from '../resilience/rateLimiter';
import { StructuredLogger } from '../observability/logger';
import { MethodRequestSchema } from '@aibos/bff-types';
import { randomUUID } from 'crypto';

export interface RequestContext {
  requestId: string;
  userId?: string;
  tenantId?: string;
  userAgent?: string;
  clientIp?: string;
}

export class MethodHandler {
  private security: SecurityValidator;
  private erpClient: ERPClient;
  private circuitBreaker: CircuitBreaker;
  private rateLimiter: TokenBucketRateLimiter;
  private logger: StructuredLogger;
  private kv: KVStore;

  constructor(config: BFFConfig, kv: KVStore, logger: StructuredLogger) {
    this.security = new SecurityValidator(config.security);
    this.erpClient = new ERPClient(config.integrations.erp, logger);
    this.circuitBreaker = new CircuitBreaker(kv, 'erp', config.resilience.circuitBreaker.erp);
    this.rateLimiter = new TokenBucketRateLimiter(kv, {
      capacity: 50, // Lower limit for method calls
      refillRate: 5,
      keyGenerator: (req) => req.headers.get('x-user-id') || req.headers.get('x-forwarded-for') || 'anonymous'
    });
    this.logger = logger;
    this.kv = kv;
  }

  async handle(request: Request, context: RequestContext): Promise<Response> {
    const { requestId } = context;
    const startTime = Date.now();

    this.logger.info('Method handler request started', {
      requestId,
      operation: 'handle_method',
      url: request.url,
      method: request.method,
      userId: context.userId,
      tenantId: context.tenantId
    });

    try {
      // Parse request
      const methodRequest = await this.parseRequest(request);
      
      // Security validation
      if (!this.security.validateMethod(methodRequest.method)) {
        this.logger.warn('Method access denied', {
          requestId,
          operation: 'security_validation',
          method: methodRequest.method
        });
        
        const envelope = createErrorEnvelope(
          requestId,
          'FORBIDDEN',
          `Method '${methodRequest.method}' is not allowed`
        );
        return createJSONResponse(envelope, 403);
      }

      // Rate limiting
      const rateLimitResult = await this.rateLimiter.checkLimit(request);
      if (!rateLimitResult.allowed) {
        this.logger.warn('Rate limit exceeded for method call', {
          requestId,
          operation: 'rate_limiting',
          method: methodRequest.method,
          remaining: rateLimitResult.remaining
        });

        const envelope = createErrorEnvelope(
          requestId,
          'RATE_LIMITED',
          'Rate limit exceeded',
          { retryAfter: rateLimitResult.retryAfter },
          rateLimitResult.retryAfter
        );
        
        return createJSONResponse(envelope, 429, {
          'Retry-After': rateLimitResult.retryAfter?.toString() || '60'
        });
      }

      // Check idempotency for write operations
      let idempotencyKey: string | null = null;
      if (this.isWriteOperation(methodRequest.method)) {
        idempotencyKey = this.generateIdempotencyKey(methodRequest);
        const existingResult = await this.kv.get(`idempotency:${idempotencyKey}`);
        
        if (existingResult) {
          this.logger.info('Idempotent request detected', {
            requestId,
            operation: 'idempotency_check',
            method: methodRequest.method,
            idempotencyKey
          });

          const cachedResponse = JSON.parse(existingResult);
          return createJSONResponse(cachedResponse, 200, {
            'X-Idempotency': 'HIT'
          });
        }
      }

      // Execute with circuit breaker
      const erpResponse = await this.circuitBreaker.execute(async () => {
        return await this.erpClient.callMethod({
          method: methodRequest.method,
          args: methodRequest.args
        });
      });

      const duration = Date.now() - startTime;
      
      this.logger.info('Method handler request completed', {
        requestId,
        operation: 'handle_method',
        method: methodRequest.method,
        duration
      });

      const envelope = createSuccessEnvelope(requestId, erpResponse, {
        performance: { duration, upstream: duration - 20 }
      });

      // Store idempotency result for write operations
      if (idempotencyKey) {
        await this.kv.set(`idempotency:${idempotencyKey}`, JSON.stringify(envelope), 3600); // 1 hour
      }

      return createJSONResponse(envelope, 200, {
        'X-Idempotency': idempotencyKey ? 'MISS' : undefined
      });

    } catch (error) {
      const duration = Date.now() - startTime;
      
      this.logger.error('Method handler error', error as Error, {
        requestId,
        operation: 'handle_method',
        duration
      });

      if (error instanceof ERPClientError) {
        const envelope = createErrorEnvelope(
          requestId,
          'UPSTREAM_ERROR',
          error.message,
          { 
            statusCode: error.statusCode,
            erpError: error.erpError 
          }
        );
        return createJSONResponse(envelope, error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 502);
      }

      const envelope = createErrorEnvelope(
        requestId,
        'INTERNAL_ERROR',
        'Internal server error'
      );
      return createJSONResponse(envelope, 500);
    }
  }

  private async parseRequest(request: Request): Promise<{
    method: string;
    args: Record<string, unknown>;
  }> {
    const url = new URL(request.url);
    const pathParts = url.pathname.split('/').filter(Boolean);

    // Extract method from path: /api/erp/method/{method}
    if (pathParts.length < 4 || pathParts[2] !== 'method') {
      throw new Error('Invalid method path');
    }

    const method = decodeURIComponent(pathParts.slice(3).join('.'));

    let args: Record<string, unknown> = {};
    
    if (request.method === 'POST') {
      const contentType = request.headers.get('content-type') || '';
      
      if (contentType.includes('application/json')) {
        try {
          const body = await request.text();
          if (body.trim()) {
            args = JSON.parse(body);
          }
        } catch (error) {
          throw new Error('Invalid JSON in request body');
        }
      }
    }

    // Validate and sanitize args
    const validatedArgs = MethodRequestSchema.parse(args);

    return {
      method,
      args: validatedArgs
    };
  }

  private isWriteOperation(method: string): boolean {
    const readOnlyMethods = new Set([
      'frappe.client.get_value',
      'frappe.client.get_list',
      'frappe.client.search_link',
      'frappe.client.get_doc'
    ]);

    return !readOnlyMethods.has(method);
  }

  private generateIdempotencyKey(request: { method: string; args: Record<string, unknown> }): string {
    const keyData = {
      method: request.method,
      args: request.args
    };
    
    // Create deterministic hash of method + args
    const hash = Buffer.from(JSON.stringify(keyData)).toString('base64url');
    return hash.substring(0, 32); // Limit key length
  }
}
EOF

cd ../..
```

#### Step 2.1.5: Implement Upload Handler
```bash
cd packages/bff-core

cat > src/handlers/uploadHandler.ts << 'EOF'
import type { BFFConfig, KVStore } from '@aibos/bff-types';
import { 
  createSuccessEnvelope, 
  createErrorEnvelope,
  createJSONResponse 
} from '../contracts/envelope';
import { SecurityValidator } from '../security/validator';
import { ERPClient, ERPClientError } from '../integrations/erpClient';
import { CircuitBreaker } from '../resilience/circuitBreaker';
import { StructuredLogger } from '../observability/logger';
import { fileTypeFromBuffer } from 'file-type';

export interface RequestContext {
  requestId: string;
  userId?: string;
  tenantId?: string;
}

export interface UploadRequest {
  file: Buffer;
  filename: string;
  doctype?: string;
  docname?: string;
  fieldname?: string;
}

export class UploadHandler {
  private security: SecurityValidator;
  private erpClient: ERPClient;
  private circuitBreaker: CircuitBreaker;
  private logger: StructuredLogger;
  
  // Allowed MIME types
  private readonly allowedMimeTypes = new Set([
    'image/jpeg',
    'image/png', 
    'image/gif',
    'image/webp',
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]);

  private readonly maxFileSize = 10 * 1024 * 1024; // 10MB

  constructor(config: BFFConfig, kv: KVStore, logger: StructuredLogger) {
    this.security = new SecurityValidator(config.security);
    this.erpClient = new ERPClient(config.integrations.erp, logger);
    this.circuitBreaker = new CircuitBreaker(kv, 'erp', config.resilience.circuitBreaker.erp);
    this.logger = logger;
  }

  async handle(request: Request, context: RequestContext): Promise<Response> {
    const { requestId } = context;
    const startTime = Date.now();

    this.logger.info('Upload handler request started', {
      requestId,
      operation: 'handle_upload',
      contentLength: request.headers.get('content-length'),
      contentType: request.headers.get('content-type'),
      userId: context.userId
    });

    try {
      // Parse multipart form data
      const uploadRequest = await this.parseUploadRequest(request);
      
      // Validate file size
      if (uploadRequest.file.length > this.maxFileSize) {
        this.logger.warn('File size exceeded', {
          requestId,
          operation: 'file_validation',
          fileSize: uploadRequest.file.length,
          maxSize: this.maxFileSize,
          filename: uploadRequest.filename
        });

        const envelope = createErrorEnvelope(
          requestId,
          'PAYLOAD_TOO_LARGE',
          `File size exceeds maximum allowed size of ${this.maxFileSize / 1024 / 1024}MB`
        );
        return createJSONResponse(envelope, 413);
      }

      // Validate MIME type
      const fileType = await fileTypeFromBuffer(uploadRequest.file);
      const mimeType = fileType?.mime || 'application/octet-stream';
      
      if (!this.allowedMimeTypes.has(mimeType)) {
        this.logger.warn('Invalid file type', {
          requestId,
          operation: 'mime_validation',
          detectedMimeType: mimeType,
          filename: uploadRequest.filename
        });

        const envelope = createErrorEnvelope(
          requestId,
          'BAD_REQUEST',
          `File type '${mimeType}' is not allowed`
        );
        return createJSONResponse(envelope, 400);
      }

      // Validate doctype if provided
      if (uploadRequest.doctype && !this.security.validateResource(uploadRequest.doctype)) {
        const envelope = createErrorEnvelope(
          requestId,
          'FORBIDDEN',
          `Document type '${uploadRequest.doctype}' is not allowed`
        );
        return createJSONResponse(envelope, 403);
      }

      // Upload to ERP with circuit breaker
      const uploadResult = await this.circuitBreaker.execute(async () => {
        return await this.erpClient.uploadFile({
          file: uploadRequest.file,
          filename: uploadRequest.filename,
          doctype: uploadRequest.doctype,
          docname: uploadRequest.docname,
          fieldname: uploadRequest.fieldname
        });
      });

      const duration = Date.now() - startTime;
      
      this.logger.info('Upload handler request completed', {
        requestId,
        operation: 'handle_upload',
        duration,
        filename: uploadRequest.filename,
        fileSize: uploadRequest.file.length,
        mimeType,
        fileUrl: uploadResult.file_url
      });

      const envelope = createSuccessEnvelope(requestId, {
        file_url: uploadResult.file_url,
        file_name: uploadResult.file_name,
        mime_type: mimeType,
        size: uploadRequest.file.length
      }, {
        performance: { duration, upstream: duration - 30 }
      });

      return createJSONResponse(envelope, 200);

    } catch (error) {
      const duration = Date.now() - startTime;
      
      this.logger.error('Upload handler error', error as Error, {
        requestId,
        operation: 'handle_upload',
        duration
      });

      if (error instanceof ERPClientError) {
        const envelope = createErrorEnvelope(
          requestId,
          'UPSTREAM_ERROR',
          error.message,
          { erpError: error.erpError }
        );
        return createJSONResponse(envelope, error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 502);
      }

      const envelope = createErrorEnvelope(
        requestId,
        'INTERNAL_ERROR',
        'Upload failed'
      );
      return createJSONResponse(envelope, 500);
    }
  }

  private async parseUploadRequest(request: Request): Promise<UploadRequest> {
    const contentType = request.headers.get('content-type') || '';
    
    if (!contentType.includes('multipart/form-data')) {
      throw new Error('Request must be multipart/form-data');
    }

    // Parse multipart form data
    const formData = await request.formData();
    
    const fileEntry = formData.get('file') as File;
    if (!fileEntry) {
      throw new Error('No file provided in upload request');
    }

    const file = Buffer.from(await fileEntry.arrayBuffer());
    const filename = fileEntry.name || 'unnamed';

    return {
      file,
      filename,
      doctype: formData.get('doctype')?.toString(),
      docname: formData.get('docname')?.toString(),
      fieldname: formData.get('fieldname')?.toString()
    };
  }
}
EOF

cd ../..
```

### Day 5-7: Health Checks & OpenAPI

#### Step 2.1.6: Complete Health Check System
```bash
cd packages/bff-core

cat > src/handlers/healthHandler.ts << 'EOF'
import type { HealthCheckResponse, BFFConfig, KVStore } from '@aibos/bff-types';
import { 
  createSuccessEnvelope, 
  createErrorEnvelope,
  createJSONResponse 
} from '../contracts/envelope';
import { ERPClient } from '../integrations/erpClient';
import { StructuredLogger } from '../observability/logger';

export interface HealthCheck {
  name: string;
  execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }>;
}

export interface RequestContext {
  requestId: string;
  deep?: boolean;
}

export class HealthHandler {
  private checks: Map<string, HealthCheck> = new Map();
  private logger: StructuredLogger;
  private version: string;

  constructor(config: BFFConfig, kv: KVStore, logger: StructuredLogger) {
    this.logger = logger;
    this.version = process.env.npm_package_version || '1.0.0';

    // Register default health checks
    this.registerCheck('memory', new MemoryHealthCheck());
    this.registerCheck('kv_store', new KVHealthCheck(kv));
    this.registerCheck('erp', new ERPHealthCheck(new ERPClient(config.integrations.erp, logger)));
  }

  registerCheck(name: string, check: HealthCheck): void {
    this.checks.set(name, check);
  }

  async handle(request: Request, context: RequestContext): Promise<Response> {
    const { requestId, deep = false } = context;
    const startTime = Date.now();

    this.logger.debug('Health check request started', {
      requestId,
      operation: 'health_check',
      deep
    });

    try {
      const results: HealthCheckResponse['checks'] = [];
      
      if (deep) {
        // Run all health checks
        for (const [name, check] of this.checks) {
          const checkStart = Date.now();
          
          try {
            const result = await Promise.race([
              check.execute(),
              this.timeout(5000) // 5 second timeout per check
            ]);
            
            results.push({
              name,
              status: result.healthy ? 'UP' : 'DOWN',
              duration: Date.now() - checkStart,
              details: result.details
            });
          } catch (error) {
            results.push({
              name,
              status: 'DOWN',
              duration: Date.now() - checkStart,
              details: { 
                error: error instanceof Error ? error.message : 'Unknown error' 
              }
            });
          }
        }
      } else {
        // Basic health check - just verify service is running
        results.push({
          name: 'basic',
          status: 'UP',
          duration: 1,
          details: { message: 'Service is running' }
        });
      }

      const overallStatus = this.determineOverallStatus(results);
      const duration = Date.now() - startTime;

      const healthData: HealthCheckResponse = {
        status: overallStatus,
        timestamp: new Date().toISOString(),
        version: this.version,
        checks: results,
        metadata: {
          uptime: process.uptime(),
          memory: process.memoryUsage(),
          environment: process.env.NODE_ENV || 'development'
        }
      };

      this.logger.info('Health check completed', {
        requestId,
        operation: 'health_check',
        status: overallStatus,
        duration,
        checkCount: results.length
      });

      const envelope = createSuccessEnvelope(requestId, healthData);
      const statusCode = overallStatus === 'UP' ? 200 : overallStatus === 'DEGRADED' ? 200 : 503;

      return createJSONResponse(envelope, statusCode);

    } catch (error) {
      const duration = Date.now() - startTime;
      
      this.logger.error('Health check error', error as Error, {
        requestId,
        operation: 'health_check',
        duration
      });

      const envelope = createErrorEnvelope(
        requestId,
        'INTERNAL_ERROR',
        'Health check failed'
      );
      return createJSONResponse(envelope, 500);
    }
  }

  private determineOverallStatus(checks: HealthCheckResponse['checks']): 'UP' | 'DOWN' | 'DEGRADED' {
    if (checks.length === 0) return 'UP';
    
    const statuses = checks.map(c => c.status);
    
    if (statuses.every(s => s === 'UP')) return 'UP';
    if (statuses.some(s => s === 'DOWN')) {
      // If critical services are down, mark as DOWN
      const criticalServices = ['erp', 'kv_store'];
      const downServices = checks.filter(c => c.status === 'DOWN').map(c => c.name);
      const hasCriticalDown = downServices.some(s => criticalServices.includes(s));
      
      return hasCriticalDown ? 'DOWN' : 'DEGRADED';
    }
    return 'DEGRADED';
  }

  private timeout(ms: number): Promise<never> {
    return new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Health check timeout')), ms);
    });
  }
}

// Health check implementations
class MemoryHealthCheck implements HealthCheck {
  name = 'memory';

  async execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }> {
    const usage = process.memoryUsage();
    const totalMB = Math.round(usage.rss / 1024 / 1024);
    const heapUsedMB = Math.round(usage.heapUsed / 1024 / 1024);
    const heapTotalMB = Math.round(usage.heapTotal / 1024 / 1024);
    
    // Consider unhealthy if using more than 512MB RSS
    const healthy = totalMB < 512;
    
    return {
      healthy,
      details: {
        rss_mb: totalMB,
        heap_used_mb: heapUsedMB,
        heap_total_mb: heapTotalMB,
        external_mb: Math.round(usage.external / 1024 / 1024)
      }
    };
  }
}

class KVHealthCheck implements HealthCheck {
  name = 'kv_store';

  constructor(private kv: KVStore) {}

  async execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }> {
    try {
      const testKey = `health_check:${Date.now()}`;
      const testValue = 'ping';
      
      const start = Date.now();
      await this.kv.set(testKey, testValue, 10); // 10 second TTL
      const retrieved = await this.kv.get(testKey);
      await this.kv.del(testKey);
      const duration = Date.now() - start;
      
      const healthy = retrieved === testValue && duration < 100; // Sub-100ms
      
      return {
        healthy,
        details: {
          response_time_ms: duration,
          operation: 'set_get_del'
        }
      };
    } catch (error) {
      return {
        healthy: false,
        details: {
          error: error instanceof Error ? error.message : 'Unknown error'
        }
      };
    }
  }
}

class ERPHealthCheck implements HealthCheck {
  name = 'erp';

  constructor(private erpClient: ERPClient) {}

  async execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }> {
    try {
      const start = Date.now();
      const isHealthy = await this.erpClient.ping();
      const duration = Date.now() - start;
      
      return {
        healthy: isHealthy && duration < 5000, // Sub-5s response
        details: {
          response_time_ms: duration,
          reachable: isHealthy
        }
      };
    } catch (error) {
      return {
        healthy: false,
        details: {
          error: error instanceof Error ? error.message : 'Unknown error'
        }
      };
    }
  }
}
EOF

cd ../..
```

## Sprint 2.2: OpenAPI & Contract Generation (Week 4)

### Day 8-10: OpenAPI Implementation

#### Step 2.2.1: Add OpenAPI Generation
```bash
cd packages/bff-core

# Add OpenAPI dependencies
cat > package.json << 'EOF'
{
  "name": "@aibos/bff-core",
  "version": "1.0.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "files": ["dist"],
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "clean": "rimraf dist",
    "type-check": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:ci": "vitest run --coverage"
  },
  "dependencies": {
    "@aibos/bff-types": "workspace:*",
    "@asteasolutions/zod-to-openapi": "^7.0.0",
    "file-type": "^18.7.0",
    "form-data": "^4.0.0",
    "node-fetch": "^3.3.2",
    "pino": "^8.16.2",
    "prom-client": "^15.1.0",
    "redis": "^4.6.10",
    "zod": "^3.22.4"
  },
  "devDependencies": {
    "@types/node": "^20.10.0",
    "@vitest/coverage-v8": "^1.0.4",
    "rimraf": "^5.0.5",
    "typescript": "^5.6.0",
    "vitest": "^1.0.4"
  }
}
EOF

mkdir -p src/contracts

cat > src/contracts/openapi.ts << 'EOF'
import { OpenAPIRegistry, OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { 
  ResourceListRequestSchema, 
  ResourceListResponseSchema, 
  MethodRequestSchema,
  HealthCheckResponseSchema 
} from '@aibos/bff-types';

// Create success envelope schema
const createEnvelopeSchema = <T extends z.ZodTypeAny>(dataSchema: T) => 
  z.object({
    rid: z.string().describe('Request ID for tracing'),
    status: z.literal('ok'),
    data: dataSchema,
    meta: z.object({
      cache: z.enum(['HIT', 'MISS', 'STALE']).optional(),
      pagination: z.object({
        total: z.number().optional(),
        nextOffset: z.string().optional(),
        hasMore: z.boolean().optional()
      }).optional(),
      performance: z.object({
        duration: z.number().describe('Total request duration in ms'),
        upstream: z.number().describe('Upstream request duration in ms')
      }).optional()
    }).optional()
  });

// Error envelope schema
const ErrorEnvelopeSchema = z.object({
  rid: z.string().describe('Request ID for tracing'),
  status: z.literal('error'),
  error: z.object({
    code: z.string().describe('Machine-readable error code'),
    message: z.string().describe('Human-readable error message'),
    details: z.unknown().optional().describe('Additional error context'),
    retryAfter: z.number().optional().describe('Retry delay in seconds')
  })
});

export class OpenAPIGenerator {
  private registry: OpenAPIRegistry;

  constructor() {
    this.registry = new OpenAPIRegistry();
    this.registerSchemas();
    this.registerPaths();
  }

  private registerSchemas(): void {
    this.registry.register('SuccessEnvelope', createEnvelopeSchema(z.unknown()));
    this.registry.register('ErrorEnvelope', ErrorEnvelopeSchema);
    this.registry.register('ResourceListRequest', ResourceListRequestSchema);
    this.registry.register('ResourceListResponse', ResourceListResponseSchema);
    this.registry.register('MethodRequest', MethodRequestSchema);
    this.registry.register('HealthCheckResponse', HealthCheckResponseSchema);
  }

  private registerPaths(): void {
    // Resource endpoints
    this.registry.registerPath({
      method: 'get',
      path: '/api/erp/resource/{doctype}',
      description: 'List ERP resources with filtering and pagination',
      summary: 'List resources',
      tags: ['Resources'],
      request: {
        params: z.object({
          doctype: z.string().describe('ERP document type (e.g., Customer, Item)')
        }),
        query: ResourceListRequestSchema
      },
      responses: {
        200: {
          description: 'Successful response',
          content: {
            'application/json': {
              schema: createEnvelopeSchema(ResourceListResponseSchema)
            }
          }
        },
        400: {
          description: 'Bad request',
          content: {
            'application/json': {
              schema: ErrorEnvelopeSchema
            }
          }
        },
        403: {
          description: 'Forbidden - resource not allowed',
          content: {
            'application/json': {
              schema: ErrorEnvelopeSchema
            }
          }
        },
        429: {
          description: 'Rate limit exceeded',
          headers: z.object({
            'Retry-After': z.string().describe('Seconds to wait before retry')
          }),
          content: {
            'application/json': {
              schema: ErrorEnvelopeSchema
            }
          }
        },
        503: {
          description: 'Service unavailable - circuit breaker open',
          headers: z.object({
            'Retry-After': z.string().describe('Seconds to wait before retry')
          }),
          content: {
            'application/json': {
              schema: ErrorEnvelopeSchema
            }
          }
        }
      }
    });

    // Method endpoints
    this.registry.registerPath({
      method: 'post',
      path: '/api/erp/method/{method}',
      description: 'Execute ERP method calls',
      summary: 'Execute method',
      tags: ['Methods'],
      request: {
        params: z.object({
          method: z.string().describe('ERP method name (e.g., frappe.client.get_value)')
        }),
        body: {
          content: {
            'application/json': {
              schema: MethodRequestSchema
            }
          }
        }
      },
      responses: {
        200: {
          description: 'Successful response',
          content: {
            'application/json': {
              schema: createEnvelopeSchema(z.unknown())
            }
          }
        },
        400: {
          description: 'Bad request',
          content: {
            'application/json': {
              schema: ErrorEnvelopeSchema
            }
          }
        },
        403: {
          description: 'Forbidden - method not allowed',
          content: {
            'application/json': {
              schema: ErrorEnvelopeSchema
            }
          }
        }
      }
    });

    // Upload endpoint
    this.registry.registerPath({
      method: 'post',
      path: '/api/upload',
      description: 'Upload files to ERP system',
      summary: 'Upload file',
      tags: ['Files'],
      request: {
        body: {
          content: {
            'multipart/form-data': {
              schema: z.object({
                file: z.string().format('binary').describe('File to upload'),
                doctype: z.string().optional().describe('ERP document type'),
                docname: z.string().optional().describe('Document name'),
                fieldname: z.string().optional().describe('Field name')
              })
            }
          }
        }
      },
      responses: {
        200: {
          description: 'File uploaded successfully',
          content: {
            'application/json': {
              schema: createEnvelopeSchema(z.object({
                file_url: z.string().describe('URL of uploaded file'),
                file_name: z.string().describe('Name of uploaded file'),
                mime_type: z.string().describe('MIME type of file'),
                size: z.number().describe('File size in bytes')
              }))
            }
          }
        },
        413: {
          description: 'Payload too large',
          content: {
            'application/json': {
              schema: ErrorEnvelopeSchema
            }
          }
        }
      }
    });

    // Health endpoint
    this.registry.registerPath({
      method: 'get',
      path: '/health',
      description: 'Health check endpoint',
      summary: 'Check service health',
      tags: ['Health'],
      request: {
        query: z.object({
          deep: z.boolean().optional().describe('Perform deep health checks')
        })
      },
      responses: {
        200: {
          description: 'Health check response',
          content: {
            'application/json': {
              schema: createEnvelopeSchema(HealthCheckResponseSchema)
            }
          }
        },
        503: {
          description: 'Service unhealthy',
          content: {
            'application/json': {
              schema: createEnvelopeSchema(HealthCheckResponseSchema)
            }
          }
        }
      }
    });
  }

  generateSpec(): any {
    const generator = new OpenApiGeneratorV3(this.registry.definitions);
    
    return generator.generateDocument({
      openapi: '3.0.3',
      info: {
        title: 'AI-BOS BFF API',
        version: '1.0.0',
        description: 'Backend for Frontend API for AI-BOS system providing secure, resilient access to ERP resources and methods.',
        contact: {
          name: 'AI-BOS Team',
          email: 'support@ai-bos.com'
        },
        license: {
          name: 'MIT',
          url: 'https://opensource.org/licenses/MIT'
        }
      },
      servers: [
        {
          url: '/',
          description: 'Current environment'
        }
      ],
      tags: [
        {
          name: 'Resources',
          description: 'ERP resource operations (list, read)'
        },
        {
          name: 'Methods', 
          description: 'ERP method execution'
        },
        {
          name: 'Files',
          description: 'File upload operations'
        },
        {
          name: 'Health',
          description: 'Service health and diagnostics'
        }
      ]
    });
  }
}

export function createOpenAPIHandler(): (request: Request, context: { requestId: string }) => Promise<Response> {
  const generator = new OpenAPIGenerator();
  
  return async (request: Request, context: { requestId: string }) => {
    try {
      const spec = generator.generateSpec();
      
      return new Response(JSON.stringify(spec, null, 2), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Request-ID': context.requestId
        }
      });
    } catch (error) {
      const envelope = createErrorEnvelope(
        context.requestId,
        'INTERNAL_ERROR',
        'Failed to generate OpenAPI specification'
      );
      return createJSONResponse(envelope, 500);
    }
  };
}
EOF

# Update index.ts
cat >> src/index.ts << 'EOF'
export * from './handlers/resourceHandler';
export * from './handlers/methodHandler';
export * from './handlers/uploadHandler';
export * from './handlers/healthHandler';
export * from './contracts/openapi';
EOF

cd ../..
```

### Day 11-14: Complete Next.js Integration

#### Step 2.2.1: Update Next.js Adapter with Full Implementation
```bash
cd packages/bff-next

cat > src/adapter.ts << 'EOF'
import { NextRequest, NextResponse } from 'next/server';
import { 
  extractRequestId,
  ResourceHandler,
  MethodHandler,
  UploadHandler,
  HealthHandler,
  createOpenAPIHandler,
  StructuredLogger,
  createKVStore
} from '@aibos/bff-core';
import type { BFFConfig } from '@aibos/bff-types';

export interface NextRouteContext {
  params: Record<string, string | string[]>;
}

export interface RequestHandler {
  (request: NextRequest, context: NextRouteContext): Promise<NextResponse>;
}

export class NextBFFAdapter {
  private resourceHandler: ResourceHandler;
  private methodHandler: MethodHandler;
  private uploadHandler: UploadHandler;
  private healthHandler: HealthHandler;
  private openAPIHandler: ReturnType<typeof createOpenAPIHandler>;
  private logger: StructuredLogger;

  constructor(private config: BFFConfig) {
    this.logger = new StructuredLogger({
      level: config.observability.logging.level,
      service: 'bff-next',
      environment: process.env.NODE_ENV || 'development',
      format: config.observability.logging.format
    });

    const kv = createKVStore(config.integrations);

    this.resourceHandler = new ResourceHandler(config, kv, this.logger);
    this.methodHandler = new MethodHandler(config, kv, this.logger);
    this.uploadHandler = new UploadHandler(config, kv, this.logger);
    this.healthHandler = new HealthHandler(config, kv, this.logger);
    this.openAPIHandler = createOpenAPIHandler();
  }

  createResourceHandler(): RequestHandler {
    return async (request: NextRequest, context: NextRouteContext) => {
      const rid = extractRequestId(request.headers);
      
      try {
        const response = await this.resourceHandler.handle(request, {
          requestId: rid,
          userId: request.headers.get('x-user-id') || undefined,
          tenantId: request.headers.get('x-tenant-id') || undefined,
          userAgent: request.headers.get('user-agent') || undefined,
          clientIp: request.headers.get('x-forwarded-for') || undefined
        });

        return this.convertToNextResponse(response, rid);

      } catch (error) {
        this.logger.error('Resource handler error', error as Error, {
          requestId: rid,
          operation: 'next_resource_handler'
        });

        return NextResponse.json(
          {
            rid,
            status: 'error',
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Internal server error'
            }
          },
          { status: 500 }
        );
      }
    };
  }

  createMethodHandler(): RequestHandler {
    return async (request: NextRequest, context: NextRouteContext) => {
      const rid = extractRequestId(request.headers);
      
      try {
        const response = await this.methodHandler.handle(request, {
          requestId: rid,
          userId: request.headers.get('x-user-id') || undefined,
          tenantId: request.headers.get('x-tenant-id') || undefined,
          userAgent: request.headers.get('user-agent') || undefined,
          clientIp: request.headers.get('x-forwarded-for') || undefined
        });

        return this.convertToNextResponse(response, rid);

      } catch (error) {
        this.logger.error('Method handler error', error as Error, {
          requestId: rid,
          operation: 'next_method_handler'
        });

        return NextResponse.json(
          {
            rid,
            status: 'error',
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Internal server error'
            }
          },
          { status: 500 }
        );
      }
    };
  }

  createUploadHandler(): RequestHandler {
    return async (request: NextRequest, context: NextRouteContext) => {
      const rid = extractRequestId(request.headers);
      
      try {
        const response = await this.uploadHandler.handle(request, {
          requestId: rid,
          userId: request.headers.get('x-user-id') || undefined,
          tenantId: request.headers.get('x-tenant-id') || undefined
        });

        return this.convertToNextResponse(response, rid);

      } catch (error) {
        this.logger.error('Upload handler error', error as Error, {
          requestId: rid,
          operation: 'next_upload_handler'
        });

        return NextResponse.json(
          {
            rid,
            status: 'error',
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Upload failed'
            }
          },
          { status: 500 }
        );
      }
    };
  }

  createHealthHandler(): RequestHandler {
    return async (request: NextRequest) => {
      const rid = extractRequestId(request.headers);
      const url = new URL(request.url);
      const deep = url.searchParams.get('deep') === 'true';
      
      try {
        const response = await this.healthHandler.handle(request, {
          requestId: rid,
          deep
        });

        return this.convertToNextResponse(response, rid);

      } catch (error) {
        this.logger.error('Health handler error', error as Error, {
          requestId: rid,
          operation: 'next_health_handler'
        });

        return NextResponse.json(
          {
            rid,
            status: 'error',
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Health check failed'
            }
          },
          { status: 500 }
        );
      }
    };
  }

  createOpenAPIHandler(): RequestHandler {
    return async (request: NextRequest) => {
      const rid = extractRequestId(request.headers);
      
      try {
        const response = await this.openAPIHandler(request, { requestId: rid });
        return this.convertToNextResponse(response, rid);

      } catch (error) {
        this.logger.error('OpenAPI handler error', error as Error, {
          requestId: rid,
          operation: 'next_openapi_handler'
        });

        return NextResponse.json(
          {
            rid,
            status: 'error',
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Failed to generate API documentation'
            }
          },
          { status: 500 }
        );
      }
    };
  }

  private convertToNextResponse(response: Response, requestId: string): NextResponse {
    const headers = new Headers(response.headers);
    
    // Add security headers
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Frame-Options', 'DENY');
    headers.set('X-Request-ID', requestId);
    headers.set('X-Powered-By', 'AI-BOS-BFF');

    return new NextResponse(response.body, {
      status: response.status,
      headers
    });
  }
}
EOF

cd ../..
```

#### Step 2.2.2: Update Next.js Routes
```bash
cd apps/frontend

# Update resource route
cat > app/api/erp/resource/[...path]/route.ts << 'EOF'
import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function GET(
  request: NextRequest,
  { params }: { params: { path: string[] } }
) {
  return adapter.createResourceHandler()(request, { params: { path: params.path } });
}

export const runtime = 'nodejs';
EOF

# Update method route
cat > app/api/erp/method/[...path]/route.ts << 'EOF'
import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function POST(
  request: NextRequest,
  { params }: { params: { path: string[] } }
) {
  return adapter.createMethodHandler()(request, { params: { path: params.path } });
}

export const runtime = 'nodejs';
EOF

# Create upload route
cat > app/api/upload/route.ts << 'EOF'
import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function POST(request: NextRequest) {
  return adapter.createUploadHandler()(request, { params: {} });
}

export const runtime = 'nodejs';
export const maxDuration = 60; // 60 seconds for file uploads
EOF

# Update health route
cat > app/api/health/route.ts << 'EOF'
import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function GET(request: NextRequest) {
  return adapter.createHealthHandler()(request, { params: {} });
}
EOF

# Create OpenAPI route
cat > app/api/openapi/route.ts << 'EOF'
import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function GET(request: NextRequest) {
  return adapter.createOpenAPIHandler()(request, { params: {} });
}
EOF

cd ../..
```

## Phase 2 Testing & Validation

### Step 2.3.1: Add Comprehensive Tests
```bash
# Create integration tests for new handlers
mkdir -p tests/integration

cat > tests/integration/resource.test.ts << 'EOF'
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { TestServer } from '../helpers/testServer';
import { MockERPServer } from '../helpers/mockERPServer';

describe('Resource Handler Integration', () => {
  let testServer: TestServer;
  let mockERP: MockERPServer;

  beforeAll(async () => {
    mockERP = new MockERPServer();
    await mockERP.start(8001);

    testServer = new TestServer({
      integrations: {
        erp: {
          baseUrl: 'http://localhost:8001',
          apiKey: 'test-key',
          apiSecret: 'test-secret',
          timeout: 5000
        }
      }
    });
    await testServer.start();
  });

  afterAll(async () => {
    await testServer.stop();
    await mockERP.stop();
  });

  beforeEach(async () => {
    await mockERP.reset();
  });

  describe('GET /api/erp/resource/{doctype}', () => {
    it('should return resource list with correct envelope structure', async () => {
      // Arrange
      mockERP.mockResourceList('Customer', {
        data: [
          { name: 'CUST-001', customer_name: 'Acme Corp', customer_group: 'Commercial' },
          { name: 'CUST-002', customer_name: 'Beta Inc', customer_group: 'Retail' }
        ],
        total: 2
      });

      // Act
      const response = await testServer.fetch('/api/erp/resource/Customer?limit=10&fields=["name","customer_name"]');
      const body = await response.json();

      // Assert
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expect(response.headers.get('x-cache')).toBe('MISS');

      expect(body).toMatchObject({
        rid: expect.any(String),
        status: 'ok',
        data: {
          items: expect.arrayContaining([
            expect.objectContaining({ 
              name: 'CUST-001',
              customer_name: 'Acme Corp' 
            }),
            expect.objectContaining({ 
              name: 'CUST-002',
              customer_name: 'Beta Inc' 
            })
          ]),
          total: 2
        },
        meta: expect.objectContaining({
          cache: 'MISS',
          performance: expect.objectContaining({
            duration: expect.any(Number),
            upstream: expect.any(Number)
          })
        })
      });
    });

    it('should return cached response on second request', async () => {
      // Arrange
      mockERP.mockResourceList('Item', {
        data: [{ name: 'ITEM-001', item_name: 'Test Item' }]
      });

      // Act - First request
      const firstResponse = await testServer.fetch('/api/erp/resource/Item?limit=5');
      const firstBody = await firstResponse.json();

      // Act - Second request (should be cached)
      const secondResponse = await testServer.fetch('/api/erp/resource/Item?limit=5');
      const secondBody = await secondResponse.json();

      // Assert
      expect(firstResponse.headers.get('x-cache')).toBe('MISS');
      expect(secondResponse.headers.get('x-cache')).toBe('HIT');
      expect(secondBody.meta.cache).toBe('HIT');
      expect(secondBody.data).toEqual(firstBody.data);
    });

    it('should enforce security allow-lists', async () => {
      // Act - Try to access non-allowed resource
      const response = await testServer.fetch('/api/erp/resource/SystemSettings');
      const body = await response.json();

      // Assert
      expect(response.status).toBe(403);
      expect(body).toMatchObject({
        rid: expect.any(String),
        status: 'error',
        error: {
          code: 'FORBIDDEN',
          message: expect.stringContaining('not allowed')
        }
      });
    });

    it('should handle rate limiting', async () => {
      // Arrange - Configure tight rate limit
      const requests = Array.from({ length: 25 }, (_, i) =>
        testServer.fetch('/api/erp/resource/Customer', {
          headers: { 'X-User-ID': 'rate-limit-test' }
        })
      );

      // Act
      const responses = await Promise.all(requests);
      const statuses = responses.map(r => r.status);

      // Assert
      expect(statuses.filter(s => s === 200).length).toBeLessThan(25);
      expect(statuses.filter(s => s === 429).length).toBeGreaterThan(0);

      const rateLimitedResponse = responses.find(r => r.status === 429);
      expect(rateLimitedResponse?.headers.get('retry-after')).toBeTruthy();
      expect(rateLimitedResponse?.headers.get('x-ratelimit-remaining')).toBe('0');
    });
  });
});
EOF

cat > tests/integration/method.test.ts << 'EOF'
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { TestServer } from '../helpers/testServer';
import { MockERPServer } from '../helpers/mockERPServer';

describe('Method Handler Integration', () => {
  let testServer: TestServer;
  let mockERP: MockERPServer;

  beforeAll(async () => {
    mockERP = new MockERPServer();
    await mockERP.start(8002);

    testServer = new TestServer({
      integrations: {
        erp: {
          baseUrl: 'http://localhost:8002',
          apiKey: 'test-key',
          apiSecret: 'test-secret',
          timeout: 5000
        }
      }
    });
    await testServer.start();
  });

  afterAll(async () => {
    await testServer.stop();
    await mockERP.stop();
  });

  beforeEach(async () => {
    await mockERP.reset();
  });

  describe('POST /api/erp/method/{method}', () => {
    it('should execute allowed ERP methods', async () => {
      // Arrange
      mockERP.mockMethodCall('frappe.client.get_value', {
        message: 'Acme Corporation'
      });

      // Act
      const response = await testServer.fetch('/api/erp/method/frappe.client.get_value', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doctype: 'Customer',
          name: 'CUST-001',
          fieldname: 'customer_name'
        })
      });
      const body = await response.json();

      // Assert
      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        rid: expect.any(String),
        status: 'ok',
        data: 'Acme Corporation'
      });
    });

    it('should reject non-allowed methods', async () => {
      // Act
      const response = await testServer.fetch('/api/erp/method/dangerous.delete_all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const body = await response.json();

      // Assert
      expect(response.status).toBe(403);
      expect(body.error.code).toBe('FORBIDDEN');
    });

    it('should handle idempotency for write operations', async () => {
      // Arrange
      mockERP.mockMethodCall('frappe.client.insert', {
        message: { name: 'NEW-001', docstatus: 1 }
      });

      const requestBody = {
        doctype: 'Customer',
        doc: { customer_name: 'New Customer', customer_group: 'Commercial' }
      };

      // Act - First request
      const firstResponse = await testServer.fetch('/api/erp/method/frappe.client.insert', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-User-ID': 'idempotency-test'
        },
        body: JSON.stringify(requestBody)
      });

      // Act - Second identical request
      const secondResponse = await testServer.fetch('/api/erp/method/frappe.client.insert', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-User-ID': 'idempotency-test'
        },
        body: JSON.stringify(requestBody)
      });

      // Assert
      expect(firstResponse.status).toBe(200);
      expect(secondResponse.status).toBe(200);
      expect(firstResponse.headers.get('x-idempotency')).toBe('MISS');
      expect(secondResponse.headers.get('x-idempotency')).toBe('HIT');

      const firstBody = await firstResponse.json();
      const secondBody = await secondResponse.json();
      expect(secondBody.data).toEqual(firstBody.data);
    });
  });
});
EOF

cd ../..
```

## Phase 2 Completion Checklist

### Technical Deliverables
- [ ] **ERP Client**: Complete integration with error handling, retries, and timeout
- [ ] **Resource Handler**: Full CRUD operations with caching and security
- [ ] **Method Handler**: Secure method execution with idempotency
- [ ] **Upload Handler**: File upload with MIME validation and size limits
- [ ] **Health Checks**: Comprehensive health monitoring with dependency checks
- [ ] **OpenAPI Generation**: Complete API documentation from schemas
- [ ] **KV Storage**: Redis integration with fallback to memory
- [ ] **Security**: Complete allow-list enforcement and input validation
- [ ] **Rate Limiting**: Distributed token bucket implementation
- [ ] **Circuit Breaker**: Resilience pattern with proper state management

### Quality Gates
- [ ] **TypeScript Strict**: All code compiles without errors
- [ ] **Zero Linting Errors**: ESLint and Prettier compliance
- [ ] **Test Coverage**: 90%+ coverage on all handlers
- [ ] **Integration Tests**: All API endpoints tested end-to-end
- [ ] **Performance**: Sub-500ms response time for cached requests
- [ ] **Security**: All security validations tested and working
- [ ] **Documentation**: OpenAPI spec generates correctly

### Operational Readiness
- [ ] **Logging**: Structured logs for all operations
- [ ] **Metrics**: Performance and error metrics collection
- [ ] **Health Monitoring**: Deep health checks for all dependencies
- [ ] **Error Handling**: Consistent error responses across all handlers
- [ ] **Caching**: Intelligent caching with proper invalidation
- [ ] **Resilience**: Circuit breaker and rate limiting tested under load

## Next Steps (Phase 3)

After completing Phase 2, you'll have a fully functional BFF with:
- Complete ERP integration
- All security and resilience patterns implemented
- Comprehensive testing coverage
- Production-ready error handling and observability

Phase 3 will focus on:
1. **Standalone Adapter**: Hono-based independent server
2. **Advanced Observability**: Prometheus metrics and Grafana dashboards
3. **Performance Optimization**: Advanced caching and optimization
4. **Multi-tenant Support**: Tenant isolation and configuration
5. **Deployment Automation**: CI/CD pipeline and infrastructure

This ensures you have an amazing, wow-level BFF that's truly production-ready and prevents all the contamination issues from your previous implementation!
