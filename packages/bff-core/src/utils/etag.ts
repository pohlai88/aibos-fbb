/**
 * ETag and conditional request handling
 * Supports weak/strong ETags, wildcard matching, and multiple values
 */

import { createHash } from 'node:crypto';

/**
 * Generate ETag from content
 */
export function generateETag(content: string, weak = true): string {
  const hash = createHash('md5').update(content).digest('hex').slice(0, 16);
  return weak ? `W/"${hash}"` : `"${hash}"`;
}

/**
 * Parse If-None-Match header value
 */
export function parseIfNoneMatch(value?: string | null): string[] | '*' {
  if (!value) return [];

  const trimmed = value.trim();
  if (trimmed === '*') return '*';

  // Split by comma and clean up each tag
  return trimmed
    .split(',')
    .map(tag => tag.trim())
    .filter(tag => tag.length > 0);
}

/**
 * Strong comparison for ETags (treats weak ETags as equivalent to strong)
 */
export function strongCompare(etag1: string, etag2: string): boolean {
  // Remove W/ prefix if present for comparison
  const tag1 = etag1.startsWith('W/') ? etag1.slice(2) : etag1;
  const tag2 = etag2.startsWith('W/') ? etag2.slice(2) : etag2;

  return tag1 === tag2;
}

/**
 * Determine if 304 Not Modified should be returned (optimized for performance)
 */
export function shouldReturnNotModified(request: Request, currentEtag: string): boolean {
  const raw = request.headers.get('if-none-match');
  if (!raw) return false;

  const inm = raw.trim();
  if (inm === '*' || inm === currentEtag) return true;

  // Fast substring match without allocations:
  // Matches ", W/"hash"" anywhere or ending position.
  if (inm.endsWith(currentEtag)) return true;

  // Prepend comma-space to ensure token boundary
  return inm.includes(`, ${currentEtag}`);
}

/**
 * Check conditional request (legacy compatibility)
 */
export function checkConditionalRequest(request: Request, etag: string): boolean {
  return shouldReturnNotModified(request, etag);
}

/**
 * Create conditional response with ETag support
 */
export function createConditionalResponse(
  content: string,
  request: Request,
  status = 200,
  additionalHeaders: Record<string, string> = {}
): Response {
  const etag = generateETag(content);
  const headers = new Headers({
    'ETag': etag,
    'Cache-Control': 'public, max-age=300',
    'Content-Type': 'application/json',
    ...additionalHeaders
  });

  if (shouldReturnNotModified(request, etag)) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(content, { status, headers });
}