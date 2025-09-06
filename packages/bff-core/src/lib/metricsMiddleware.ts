import { httpRequests, httpDuration } from './metrics.js';

export async function withMetrics<T>(
    request: Request,
    pathTemplate: string,
    handler: () => Promise<T>
): Promise<T> {
    const end = httpDuration.startTimer({ method: request.method, path: pathTemplate });

    try {
        const result = await handler();

        // Determine status class from result if it's a Response
        let statusClass = '2xx'; // default success
        if (result && typeof result === 'object' && 'status' in result) {
            const status = (result as any).status;
            if (typeof status === 'number') {
                statusClass = Math.floor(status / 100) + 'xx';
            }
        }

        httpRequests.inc({ method: request.method, path: pathTemplate, status_class: statusClass });
        return result;
    } catch (error) {
        // Error occurred - record 5xx
        httpRequests.inc({ method: request.method, path: pathTemplate, status_class: '5xx' });
        throw error;
    } finally {
        end();
    }
}

export async function withMetricsResponse(
    request: Request,
    pathTemplate: string,
    handler: () => Promise<Response>
): Promise<Response> {
    const end = httpDuration.startTimer({ method: request.method, path: pathTemplate });

    try {
        const response = await handler();
        const statusClass = Math.floor(response.status / 100) + 'xx';
        httpRequests.inc({ method: request.method, path: pathTemplate, status_class: statusClass });
        return response;
    } catch (error) {
        // Error occurred - record 5xx
        httpRequests.inc({ method: request.method, path: pathTemplate, status_class: '5xx' });
        throw error;
    } finally {
        end();
    }
}
