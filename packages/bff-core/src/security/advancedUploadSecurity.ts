/**
 * Advanced File Upload Security
 * Protects against sophisticated file-based attacks
 */

import { UnicodeSecurityManager } from "./unicodeSecurity.js";
import { createHash } from "node:crypto";

// Dangerous double extensions
const DANGEROUS_EXTENSIONS = new Set([
  "exe",
  "bat",
  "cmd",
  "com",
  "pif",
  "scr",
  "vbs",
  "vbe",
  "js",
  "jar",
  "app",
  "deb",
  "pkg",
  "dmg",
  "rpm",
  "run",
  "msi",
  "reg",
  "ps1",
  "sh",
]);

// Archive magic bytes
const ARCHIVE_SIGNATURES = new Map([
  ["zip", [0x50, 0x4b, 0x03, 0x04]],
  ["rar", [0x52, 0x61, 0x72, 0x21]],
  ["7z", [0x37, 0x7a, 0xbc, 0xaf]],
  ["tar", [0x75, 0x73, 0x74, 0x61]],
  ["gzip", [0x1f, 0x8b]],
]);

export class AdvancedUploadSecurity {
  private static readonly MAX_FILENAME_LENGTH = 255;
  private static readonly MAX_COMPRESSION_RATIO = 100;
  private static readonly MAX_UNCOMPRESSED_SIZE = 100 * 1024 * 1024; // 100MB
  private static readonly MAX_ARCHIVE_ENTRIES = 1000;

  /**
   * Comprehensive filename validation
   */
  static validateFilename(filename: string): FilenameValidationResult {
    // Normalize Unicode in filename
    const normalized = UnicodeSecurityManager.sanitizeInput(filename, {
      allowNonASCII: true,
      removeInvisible: true,
      removeBidiOverride: true,
      normalizeForm: "NFC",
      maxLength: this.MAX_FILENAME_LENGTH,
    });

    // Check for confusables in filename
    const confusableResult =
      UnicodeSecurityManager.detectConfusables(normalized);
    if (confusableResult.suspiciousScore > 0.2) {
      return {
        valid: false,
        error: "SUSPICIOUS_FILENAME",
        details: {
          suspiciousScore: confusableResult.suspiciousScore,
          confusables: confusableResult.confusables,
        },
      };
    }

    // Check for double extensions
    const doubleExtensionResult = this.detectDoubleExtension(normalized);
    if (doubleExtensionResult.hasDangerousDoubleExtension) {
      return {
        valid: false,
        error: "DANGEROUS_DOUBLE_EXTENSION",
        details: { ...doubleExtensionResult },
      };
    }

    // Check for path traversal
    if (this.containsPathTraversal(normalized)) {
      return {
        valid: false,
        error: "PATH_TRAVERSAL_ATTEMPT",
        details: { filename: normalized },
      };
    }

    // Check for reserved names (Windows)
    if (this.isReservedName(normalized)) {
      return {
        valid: false,
        error: "RESERVED_FILENAME",
        details: { filename: normalized },
      };
    }

    return {
      valid: true,
      normalizedFilename: normalized,
    };
  }

  /**
   * Detect dangerous double extensions
   */
  private static detectDoubleExtension(
    filename: string
  ): DoubleExtensionResult {
    const parts = filename.toLowerCase().split(".");

    if (parts.length < 3) {
      return { hasDangerousDoubleExtension: false };
    }

    // Check if the final extension is dangerous AND there are other extensions before it
    const finalExtension = parts[parts.length - 1];
    if (finalExtension && DANGEROUS_EXTENSIONS.has(finalExtension) && parts.length > 2) {
      return {
        hasDangerousDoubleExtension: true,
        dangerousExtension: finalExtension,
        finalExtension: finalExtension,
        fullPattern: parts.slice(-2).join("."), // Last two parts
      };
    }

    // Also check if any extension before the last one is dangerous
    for (let i = 1; i < parts.length - 1; i++) {
      const extension = parts[i];
      if (extension && DANGEROUS_EXTENSIONS.has(extension)) {
        return {
          hasDangerousDoubleExtension: true,
          dangerousExtension: extension,
          finalExtension: parts[parts.length - 1],
          fullPattern: parts.slice(i).join("."),
        };
      }
    }

    return { hasDangerousDoubleExtension: false };
  }

  /**
   * Advanced archive validation with ZIP bomb protection
   */
  static async validateArchive(
    buffer: Buffer,
    filename: string
  ): Promise<ArchiveValidationResult> {
    const archiveType = this.detectArchiveType(buffer);

    if (!archiveType) {
      return { valid: true }; // Not an archive
    }

    try {
      switch (archiveType) {
        case "zip":
          return await this.validateZipArchive(buffer);
        case "rar":
        case "7z":
        case "tar":
        case "gzip":
          return this.validateGenericArchive(buffer, archiveType);
        default:
          return {
            valid: false,
            error: "UNSUPPORTED_ARCHIVE_TYPE",
            details: { archiveType },
          };
      }
    } catch (error) {
      return {
        valid: false,
        error: "ARCHIVE_VALIDATION_FAILED",
        details: {
          error: error instanceof Error ? error.message : "Unknown error",
          archiveType,
        },
      };
    }
  }

  /**
   * ZIP-specific validation with bomb detection
   */
  private static async validateZipArchive(
    buffer: Buffer
  ): Promise<ArchiveValidationResult> {
    // This is a simplified implementation - in production, use a proper ZIP library
    const compressedSize = buffer.length;
    let uncompressedSize = 0;
    let entryCount = 0;

    // Parse ZIP central directory (simplified)
    const centralDirOffset = this.findZipCentralDirectory(buffer);
    if (centralDirOffset === -1) {
      return {
        valid: false,
        error: "INVALID_ZIP_STRUCTURE",
        details: { reason: "Central directory not found" },
      };
    }

    // Read central directory entries
    let offset = centralDirOffset;
    while (offset < buffer.length - 4) {
      const signature = buffer.readUInt32LE(offset);

      if (signature !== 0x02014b50) {
        // Central directory file header signature
        break;
      }

      entryCount++;

      // Check entry count limit
      if (entryCount > this.MAX_ARCHIVE_ENTRIES) {
        return {
          valid: false,
          error: "TOO_MANY_ARCHIVE_ENTRIES",
          details: {
            entryCount,
            limit: this.MAX_ARCHIVE_ENTRIES,
          },
        };
      }

      // Read uncompressed size from entry
      if (offset + 24 >= buffer.length) break;
      const entryUncompressedSize = buffer.readUInt32LE(offset + 24);
      uncompressedSize += entryUncompressedSize;

      // Check uncompressed size limit
      if (uncompressedSize > this.MAX_UNCOMPRESSED_SIZE) {
        return {
          valid: false,
          error: "ARCHIVE_TOO_LARGE_UNCOMPRESSED",
          details: {
            uncompressedSize,
            limit: this.MAX_UNCOMPRESSED_SIZE,
          },
        };
      }

      // Move to next entry
      if (offset + 32 >= buffer.length) break;
      const filenameLength = buffer.readUInt16LE(offset + 28);
      const extraFieldLength = buffer.readUInt16LE(offset + 30);
      const commentLength = buffer.readUInt16LE(offset + 32);

      offset += 46 + filenameLength + extraFieldLength + commentLength;
    }

    // Check compression ratio (ZIP bomb detection)
    const compressionRatio =
      compressedSize > 0 ? uncompressedSize / compressedSize : 0;

    if (compressionRatio > this.MAX_COMPRESSION_RATIO) {
      return {
        valid: false,
        error: "COMPRESSION_BOMB_DETECTED",
        details: {
          compressionRatio,
          compressedSize,
          uncompressedSize,
          limit: this.MAX_COMPRESSION_RATIO,
        },
      };
    }

    return {
      valid: true,
      archiveInfo: {
        type: "zip",
        entryCount,
        compressedSize,
        uncompressedSize,
        compressionRatio,
      },
    };
  }

  /**
   * Generic archive validation
   */
  private static validateGenericArchive(
    buffer: Buffer,
    type: string
  ): ArchiveValidationResult {
    // Basic size check for non-ZIP archives
    if (buffer.length > 50 * 1024 * 1024) {
      // 50MB limit for other archives
      return {
        valid: false,
        error: "ARCHIVE_TOO_LARGE",
        details: {
          size: buffer.length,
          type,
          limit: 50 * 1024 * 1024,
        },
      };
    }

    return {
      valid: true,
      archiveInfo: {
        type,
        compressedSize: buffer.length,
      },
    };
  }

  /**
   * Detect archive type from magic bytes
   */
  private static detectArchiveType(buffer: Buffer): string | null {
    if (buffer.length < 4) return null;

    for (const [type, signature] of ARCHIVE_SIGNATURES) {
      if (this.matchesSignature(buffer, signature)) {
        return type;
      }
    }

    return null;
  }

  private static matchesSignature(
    buffer: Buffer,
    signature: number[]
  ): boolean {
    if (buffer.length < signature.length) return false;

    for (let i = 0; i < signature.length; i++) {
      if (buffer[i] !== signature[i]) return false;
    }

    return true;
  }

  private static findZipCentralDirectory(buffer: Buffer): number {
    // Look for end of central directory signature from the end
    for (let i = buffer.length - 22; i >= 0; i--) {
      if (buffer.readUInt32LE(i) === 0x06054b50) {
        const centralDirOffset = buffer.readUInt32LE(i + 16);
        return centralDirOffset;
      }
    }
    return -1;
  }

  private static containsPathTraversal(filename: string): boolean {
    return (
      filename.includes("..") ||
      filename.includes("/") ||
      filename.includes("\\")
    );
  }

  private static isReservedName(filename: string): boolean {
    const reservedNames = [
      "CON",
      "PRN",
      "AUX",
      "NUL",
      "COM1",
      "COM2",
      "COM3",
      "COM4",
      "COM5",
      "COM6",
      "COM7",
      "COM8",
      "COM9",
      "LPT1",
      "LPT2",
      "LPT3",
      "LPT4",
      "LPT5",
      "LPT6",
      "LPT7",
      "LPT8",
      "LPT9",
    ];

    const nameWithoutExt = (filename.split(".")[0] || "").toUpperCase();
    return reservedNames.includes(nameWithoutExt);
  }

  /**
   * Calculate file hash for deduplication and integrity
   */
  static calculateFileHash(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex");
  }

  /**
   * Validate file content matches declared MIME type
   */
  static validateMimeTypeConsistency(
    buffer: Buffer,
    declaredMimeType: string
  ): MimeValidationResult {
    const detectedType = this.detectMimeType(buffer);

    if (!detectedType) {
      return {
        valid: true,
        warning: "MIME_TYPE_NOT_DETECTABLE",
      };
    }

    // Allow some flexibility for similar types
    const isConsistent = this.areMimeTypesCompatible(
      declaredMimeType,
      detectedType
    );

    if (!isConsistent) {
      return {
        valid: false,
        error: "MIME_TYPE_MISMATCH",
        details: {
          declared: declaredMimeType,
          detected: detectedType,
        },
      };
    }

    return { valid: true };
  }

  private static detectMimeType(buffer: Buffer): string | null {
    if (buffer.length < 4) return null;

    // Check common file signatures
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return "image/jpeg";
    }

    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return "image/png";
    }

    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
      return "image/gif";
    }

    if (
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46
    ) {
      return "application/pdf";
    }

    // Add more signatures as needed

    return null;
  }

  private static areMimeTypesCompatible(
    declared: string,
    detected: string
  ): boolean {
    if (declared === detected) return true;

    // Allow some common variations
    const compatibleTypes = new Map([
      ["image/jpg", "image/jpeg"],
      ["image/jpeg", "image/jpg"],
      ["text/plain", "text/csv"],
      ["application/octet-stream", "*"], // Generic binary
    ]);

    return (
      compatibleTypes.get(declared) === detected ||
      compatibleTypes.get(detected) === declared ||
      compatibleTypes.get(declared) === "*"
    );
  }
}

// Type definitions
interface FilenameValidationResult {
  valid: boolean;
  error?: string;
  details?: Record<string, unknown>;
  normalizedFilename?: string;
}

interface DoubleExtensionResult {
  hasDangerousDoubleExtension: boolean;
  dangerousExtension?: string;
  finalExtension?: string;
  fullPattern?: string;
}

interface ArchiveValidationResult {
  valid: boolean;
  error?: string;
  details?: Record<string, unknown>;
  archiveInfo?: {
    type: string;
    entryCount?: number;
    compressedSize: number;
    uncompressedSize?: number;
    compressionRatio?: number;
  };
}

interface MimeValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
  details?: Record<string, unknown>;
}
