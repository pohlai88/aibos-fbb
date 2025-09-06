import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

export interface CompressedData {
    data: Buffer;
    encoding: 'br' | 'gzip' | 'identity';
    originalSize: number;
    compressedSize: number;
}

export function compress(body: Uint8Array | string): CompressedData {
    const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
    const originalSize = buf.length;

    // Skip compression for small payloads (< 1KB)
    if (originalSize < 1024) {
        return {
            data: buf,
            encoding: 'identity',
            originalSize,
            compressedSize: originalSize
        };
    }

    try {
        // Prefer Brotli; fallback to Gzip for older clients
        const br = brotliCompressSync(buf, {
            params: {
                [constants.BROTLI_PARAM_QUALITY]: 5, // Good balance of speed vs compression
                [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT
            }
        });

        const gz = gzipSync(buf, { level: 6 }); // Good compression level

        // Pick the better compression ratio
        if (br.length <= gz.length) {
            return {
                data: br,
                encoding: 'br',
                originalSize,
                compressedSize: br.length
            };
        } else {
            return {
                data: gz,
                encoding: 'gzip',
                originalSize,
                compressedSize: gz.length
            };
        }
    } catch (error) {
        // Fallback to uncompressed if compression fails
        return {
            data: buf,
            encoding: 'identity',
            originalSize,
            compressedSize: originalSize
        };
    }
}

export function decompress(data: Buffer, encoding: string): Buffer {
    if (encoding === 'identity' || !encoding) {
        return data;
    }

    try {
        if (encoding === 'br') {
            const { brotliDecompressSync } = require('node:zlib');
            return brotliDecompressSync(data);
        } else if (encoding === 'gzip') {
            const { gunzipSync } = require('node:zlib');
            return gunzipSync(data);
        }
    } catch (error) {
        // Return original data if decompression fails
        return data;
    }

    return data;
}

export function supportsEncoding(acceptEncoding: string | null, encoding: string): boolean {
    if (!acceptEncoding) return encoding === 'identity';

    const accepted = acceptEncoding.toLowerCase().split(',').map(e => e.trim());

    if (encoding === 'br') {
        return accepted.includes('br') || accepted.includes('*');
    } else if (encoding === 'gzip') {
        return accepted.includes('gzip') || accepted.includes('*');
    }

    return true; // identity is always supported
}
