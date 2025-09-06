/**
 * Simplified upload validation for immediate integration
 * Focuses on magic byte validation for common file types
 */

const MAGIC_SIGNATURES: Record<string, number[]> = {
  jpg: [0xFF, 0xD8, 0xFF],
  jpeg: [0xFF, 0xD8, 0xFF],
  png: [0x89, 0x50, 0x4E, 0x47],
  gif: [0x47, 0x49, 0x46, 0x38],
  pdf: [0x25, 0x50, 0x44, 0x46], // %PDF
  webp: [0x52, 0x49, 0x46, 0x46], // RIFF
};

/**
 * Check if buffer starts with magic bytes
 */
function hasMagicBytes(buffer: Uint8Array, signature: number[]): boolean {
  if (signature.length === 0) return true; // No signature required
  if (buffer.length < signature.length) return false;
  
  return signature.every((byte, index) => buffer[index] === byte);
}

/**
 * Detect file type from magic bytes
 */
function detectFileType(buffer: Uint8Array): string | null {
  for (const [type, signature] of Object.entries(MAGIC_SIGNATURES)) {
    if (hasMagicBytes(buffer, signature)) {
      return type;
    }
  }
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
  // Get expected file type from MIME
  const expectedTypes: Record<string, string[]> = {
    'image/jpeg': ['jpg', 'jpeg'],
    'image/png': ['png'],
    'image/gif': ['gif'],
    'image/webp': ['webp'],
    'application/pdf': ['pdf'],
  };
  
  const allowedTypes = expectedTypes[file.mime.toLowerCase()];
  if (!allowedTypes) return true; // Allow unknown types to pass through basic MIME filtering
  
  // Check magic bytes
  const detectedType = detectFileType(file.bytes);
  if (!detectedType) return true; // No magic bytes detected, allow
  
  // Verify detected type matches expected type
  return allowedTypes.includes(detectedType);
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
      const headerBuffer = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
      
      const simple = validateFileUpload({
        filename: file.name,
        mime: file.type,
        bytes: headerBuffer
      });
      
      if (!simple) {
        const detectedType = detectFileType(headerBuffer);
        return {
          valid: false,
          reason: `MIME type ${file.type} doesn't match detected type ${detectedType}`,
          ...(detectedType && { detectedType })
        };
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