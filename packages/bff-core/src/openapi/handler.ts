import { createOpenAPISpec } from './spec';
import { createSuccessEnvelope, createErrorEnvelope } from '../contracts/envelope';
import { createJSONResponse } from '../utils/http';

export async function createOpenAPIHandler(requestId: string): Promise<Response> {
    try {
        const spec = createOpenAPISpec();

        const envelope = createSuccessEnvelope(requestId, spec);
        return createJSONResponse(envelope, 200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=3600' // Cache for 1 hour
        });
    } catch (error) {
        const envelope = createErrorEnvelope(
            requestId,
            'INTERNAL_ERROR',
            'Failed to generate OpenAPI specification'
        );
        return createJSONResponse(envelope, 500);
    }
}
