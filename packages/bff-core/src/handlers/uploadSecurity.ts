/**
 * Simplified upload validation for immediate integration
 * Focuses on magic byte validation for common file types
 */

const SIG = {
  JPG: new Uint8Array([0xFF, 0xD8, 0xFF]), // SOI
  PNG: new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), // \x89PNG\r\n\x1A\n
  GIF87a: new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]), // GIF87a
  GIF89a: new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), // GIF89a
  PDF: new Uint8Array([0x25, 0x50, 0x44, 0x46]), // %PDF
  RIFF: new Uint8Array([0x52, 0x49, 0x46, 0x46]), // RIFF
  ZIP: new Uint8Array([0x50, 0x4B, 0x03, 0x04]) // PK\x03\x04
} as const;

/**
 * Check if buffer starts with magic bytes
 */
function startsWith(buf: Uint8Array, sig: Uint8Array, offset = 0): boolean {
  if (buf.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[offset + i] !== sig[i]) return false;
  }
  return true;
}

/**
 * Detect file type from magic bytes
 */
type DetectedType = 'jpeg' | 'png' | 'gif' | 'pdf' | 'webp' | 'zip' | null;

function detectFileType(buffer: Uint8Array): DetectedType {
  if (startsWith(buffer, SIG.JPG)) return 'jpeg';
  if (startsWith(buffer, SIG.PNG)) return 'png';
  if (startsWith(buffer, SIG.GIF87a) || startsWith(buffer, SIG.GIF89a)) return 'gif';
  if (startsWith(buffer, SIG.PDF, 0)) return 'pdf';
  // WEBP: RIFF + "WEBP" brand at offset 8..11
  if (startsWith(buffer, SIG.RIFF, 0) && startsWith(buffer, new Uint8Array([0x57, 0x45, 0x42, 0x50]), 8)) {
    return 'webp';
  }
  if (startsWith(buffer, SIG.ZIP, 0)) return 'zip';
  return null;
}

/**
 * Simple validation interface for immediate integration
 */
export function validateFileUpload(file: {
  filename: string;
  mime: string;
  bytes: Uint8Array;
}): boolean {
  const mime = (file.mime || '').toLowerCase();
  const expected: Record<string, DetectedType[]> = {
    'image/jpeg': ['jpeg'],
    'image/jpg': ['jpeg'],
    'image/png': ['png'],
    'image/gif': ['gif'],
    'image/webp': ['webp'],
    'application/pdf': ['pdf']
  };

  const allowedDetected = expected[mime];
  // If MIME isn't a signed type we check here, allow boolean fast-path
  if (!allowedDetected) return true;

  const detected = detectFileType(file.bytes);
  // Must detect and must match for signed types
  return !!detected && allowedDetected.includes(detected);
}

/**
 * Enhanced validation (full version from uploadSecurity.ts)
 */
export async function validateFileUploadEnhanced(
  file: File,
  options: {
    maxSize?: number;
    allowedTypes?: string[];
    checkMagicBytes?: boolean;
    allowArchives?: boolean;
  } = {}
): Promise<{ valid: boolean; reason?: string; detectedType?: string }> {
  const {
    maxSize = 10 * 1024 * 1024, // 10MB default
    allowedTypes = [
      'image/jpeg', 'image/png', 'image/gif', 'image/webp',
      'application/pdf', 'text/plain', 'text/csv'
    ],
    checkMagicBytes = true,
    allowArchives = false
  } = options;

  // Check file size
  if (file.size > maxSize) {
    return {
      valid: false,
      reason: `File size ${file.size} exceeds maximum ${maxSize} bytes`
    };
  }

  // Check MIME type
  if (!allowedTypes.includes(file.type)) {
    return {
      valid: false,
      reason: `MIME type not allowed: ${file.type}`
    };
  }

  // Check magic bytes if enabled
  if (checkMagicBytes && file.size > 0) {
    try {
      const headerSize = Math.min(32, file.size);
      const header = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());

      const detectedType = detectFileType(header);
      // Block archives unless explicitly allowed
      if (detectedType === 'zip' && !allowArchives) {
        return { valid: false, reason: 'Archive files are not allowed', detectedType: 'zip' };
      }

      // Enforce magic for signed types
      const signedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']);
      if (signedMimes.has(file.type)) {
        if (!detectedType) {
          return { valid: false, reason: `Expected magic bytes for ${file.type} but none detected` };
        }
        const ok =
          (file.type.startsWith('image/jpeg') && detectedType === 'jpeg') ||
          (file.type === 'image/png' && detectedType === 'png') ||
          (file.type === 'image/gif' && detectedType === 'gif') ||
          (file.type === 'image/webp' && detectedType === 'webp') ||
          (file.type === 'application/pdf' && detectedType === 'pdf');
        if (!ok) {
          return { valid: false, reason: `MIME ${file.type} doesn't match detected type ${detectedType}`, detectedType: detectedType ?? undefined };
        }
      }

    } catch (error) {
      return {
        valid: false,
        reason: `Failed to read file for validation: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
    }
  }

  return { valid: true };
}