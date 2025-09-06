/**
 * Comprehensive Unicode Security and Normalization
 * Protects against Unicode-based attacks and spoofing
 */

// Dangerous Unicode characters that should be stripped
const DANGEROUS_UNICODE =
  /[\u200B-\u200D\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g;

// Zero-width characters
const ZERO_WIDTH_CHARS = /[\u200B\u200C\u200D\u2060\uFEFF]/g;

// Bidi override characters (can be used for spoofing)
const BIDI_OVERRIDE = /[\u202A-\u202E\u2066-\u2069]/g;

// Confusable character mappings (subset - full list would be much larger)
const CONFUSABLE_MAPPINGS = new Map([
  // Cyrillic to Latin
  ["а", "a"],
  ["е", "e"],
  ["о", "o"],
  ["р", "p"],
  ["с", "c"],
  ["х", "x"],
  ["у", "y"],
  ["А", "A"],
  ["В", "B"],
  ["Е", "E"],
  ["К", "K"],
  ["М", "M"],
  ["Н", "H"],
  ["О", "O"],
  ["Р", "P"],
  ["С", "C"],
  ["Т", "T"],
  ["У", "Y"],
  ["Х", "X"],

  // Greek to Latin
  ["α", "a"],
  ["β", "b"],
  ["γ", "y"],
  ["δ", "d"],
  ["ε", "e"],
  ["ζ", "z"],
  ["η", "n"],
  ["θ", "o"],
  ["ι", "i"],
  ["κ", "k"],
  ["λ", "l"],
  ["μ", "u"],
  ["ν", "v"],
  ["ξ", "e"],
  ["ο", "o"],
  ["π", "n"],
  ["ρ", "p"],
  ["σ", "o"],
  ["τ", "t"],
  ["υ", "u"],
  ["φ", "o"],
  ["χ", "x"],
  ["ψ", "w"],
  ["ω", "w"],

  // Mathematical alphanumeric symbols
  ["𝐀", "A"],
  ["𝐁", "B"],
  ["𝐂", "C"],
  ["𝐃", "D"],
  ["𝐄", "E"],
  ["𝐚", "a"],
  ["𝐛", "b"],
  ["𝐜", "c"],
  ["𝐝", "d"],
  ["𝐞", "e"],

  // Fullwidth characters
  ["Ａ", "A"],
  ["Ｂ", "B"],
  ["Ｃ", "C"],
  ["Ｄ", "D"],
  ["Ｅ", "E"],
  ["ａ", "a"],
  ["ｂ", "b"],
  ["ｃ", "c"],
  ["ｄ", "d"],
  ["ｅ", "e"],
]);

export class UnicodeSecurityManager {
  /**
   * Sanitize input by removing dangerous Unicode characters
   */
  static sanitizeInput(
    input: string,
    options: UnicodeSecurityOptions = {}
  ): string {
    const {
      allowNonASCII = true,
      removeInvisible = true,
      removeBidiOverride = true,
      normalizeForm = "NFC",
      maxLength = 10000,
    } = options;

    let sanitized = input;

    // Truncate to max length first (before normalization which might expand)
    if (sanitized.length > maxLength) {
      sanitized = sanitized.slice(0, maxLength);
    }

    // Unicode normalization
    sanitized = sanitized.normalize(normalizeForm);

    // Remove invisible characters
    if (removeInvisible) {
      sanitized = sanitized.replace(ZERO_WIDTH_CHARS, "");
    }

    // Remove Bidi override characters
    if (removeBidiOverride) {
      sanitized = sanitized.replace(BIDI_OVERRIDE, "");
    }

    // Remove other dangerous Unicode
    sanitized = sanitized.replace(DANGEROUS_UNICODE, "");

    // Remove control characters (except tab, newline, carriage return)
    sanitized = sanitized.replace(
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g,
      ""
    );

    // Convert to ASCII if requested
    if (!allowNonASCII) {
      sanitized = this.toSafeASCII(sanitized);
    }

    return sanitized;
  }

  /**
   * Detect confusable characters that might be used for spoofing
   */
  static detectConfusables(input: string): ConfusableDetectionResult {
    const confusables: ConfusableChar[] = [];
    const normalizedChars: string[] = [];

    for (const char of input) {
      if (CONFUSABLE_MAPPINGS.has(char)) {
        const latinEquivalent = CONFUSABLE_MAPPINGS.get(char)!;
        confusables.push({
          original: char,
          position: normalizedChars.length,
          latinEquivalent,
          unicode: char.charCodeAt(0).toString(16).padStart(4, "0"),
        });
        normalizedChars.push(latinEquivalent);
      } else {
        normalizedChars.push(char);
      }
    }

    return {
      hasConfusables: confusables.length > 0,
      confusables,
      normalizedText: normalizedChars.join(""),
      suspiciousScore: this.calculateSuspiciousScore(confusables, input.length),
    };
  }

  /**
   * Validate input length using grapheme clusters (user-visible characters)
   */
  static validateGraphemeLength(input: string, maxGraphemes: number): boolean {
    const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
    const graphemes = Array.from(segmenter.segment(input));
    return graphemes.length <= maxGraphemes;
  }

  /**
   * Convert string to safe ASCII representation
   */
  static toSafeASCII(input: string, placeholder = "?"): string {
    return input.replace(/[^\x00-\x7F]/g, placeholder);
  }

  /**
   * Normalize path segments for consistent cache keys
   */
  static normalizePathSegment(segment: string): string {
    return this.sanitizeInput(segment, {
      allowNonASCII: false,
      removeInvisible: true,
      removeBidiOverride: true,
      normalizeForm: "NFC",
      maxLength: 255,
    }).toLowerCase();
  }

  /**
   * Validate and normalize resource/method names
   */
  static validateIdentifier(
    identifier: string,
    type: "resource" | "method"
  ): string {
    const sanitized = this.sanitizeInput(identifier, {
      allowNonASCII: false,
      removeInvisible: true,
      removeBidiOverride: true,
      normalizeForm: "NFC",
      maxLength: type === "resource" ? 64 : 128,
    });

    // Check for confusables
    const confusableResult = this.detectConfusables(identifier);
    if (confusableResult.suspiciousScore > 0.3) {
      throw new UnicodeSecurityError("SUSPICIOUS_IDENTIFIER", {
        identifier,
        type,
        suspiciousScore: confusableResult.suspiciousScore,
        confusables: confusableResult.confusables,
      });
    }

    // Validate format
    if (!/^[a-zA-Z][a-zA-Z0-9._\s-]*$/.test(sanitized)) {
      throw new UnicodeSecurityError("INVALID_IDENTIFIER_FORMAT", {
        identifier: sanitized,
        type,
        expectedFormat: "alphanumeric with dots, spaces, underscores, hyphens",
      });
    }

    return sanitized;
  }

  private static calculateSuspiciousScore(
    confusables: ConfusableChar[],
    totalLength: number
  ): number {
    if (totalLength === 0) return 0;

    // Base score from confusable ratio
    const confusableRatio = confusables.length / totalLength;

    // Penalty for multiple different scripts
    const scripts = new Set(
      confusables.map((c) => this.getUnicodeScript(c.original))
    );
    const scriptPenalty = Math.min(scripts.size * 0.2, 0.5);

    // Penalty for high-risk confusables (like Cyrillic 'a' -> Latin 'a')
    const highRiskCount = confusables.filter((c) =>
      ["а", "о", "е", "р", "с"].includes(c.original)
    ).length;
    const highRiskPenalty = highRiskCount * 0.1;

    return Math.min(confusableRatio + scriptPenalty + highRiskPenalty, 1.0);
  }

  private static getUnicodeScript(char: string): string {
    const code = char.charCodeAt(0);

    if (code >= 0x0400 && code <= 0x04ff) return "Cyrillic";
    if (code >= 0x0370 && code <= 0x03ff) return "Greek";
    if (code >= 0x1d400 && code <= 0x1d7ff) return "Mathematical";
    if (code >= 0xff00 && code <= 0xffef) return "Fullwidth";

    return "Unknown";
  }
}

interface UnicodeSecurityOptions {
  allowNonASCII?: boolean;
  removeInvisible?: boolean;
  removeBidiOverride?: boolean;
  normalizeForm?: "NFC" | "NFD" | "NFKC" | "NFKD";
  maxLength?: number;
}

interface ConfusableChar {
  original: string;
  position: number;
  latinEquivalent: string;
  unicode: string;
}

interface ConfusableDetectionResult {
  hasConfusables: boolean;
  confusables: ConfusableChar[];
  normalizedText: string;
  suspiciousScore: number;
}

export class UnicodeSecurityError extends Error {
  constructor(
    public code: string,
    public details: Record<string, unknown>
  ) {
    super(`Unicode Security Error: ${code}`);
    this.name = "UnicodeSecurityError";
  }
}
