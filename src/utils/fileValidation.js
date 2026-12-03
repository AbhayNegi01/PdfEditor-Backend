import fs from "fs-extra";
import path from "path";
import ApiError from "./ApiError.js";

/**
 * Recover UTF-8 characters when Multer/Busboy decoded a UTF-8 header string as latin1.
 */
export function decodeUploadFilename(rawName = "document.pdf") {
  const str = String(rawName || "document.pdf");
  try {
    // Only attempt latin1 -> utf8 recovery when all codepoints fit in a single byte
    if (/^[\u0000-\u00ff]+$/.test(str) && /[\u0080-\u00ff]/.test(str)) {
      const decoded = Buffer.from(str, "latin1").toString("utf8");
      if (!decoded.includes("\uFFFD")) {
        return decoded;
      }
    }
  } catch {
    // Fall back to original string
  }
  return str;
}

/**
 * Strip path segments, control characters, and header-unsafe characters from filenames.
 */
export function sanitizeFilename(originalName = "document.pdf", fallbackExt = ".pdf") {
  const base = path
    .basename(String(originalName))
    .replace(/[\r\n\0"\\/:*?<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  if (!base || base === "." || base === "..") {
    return `document${fallbackExt}`;
  }
  return base.slice(0, 140);
}

/**
 * Sanitize a filename to pure printable ASCII for local temp disk paths and HTTP filename="...".
 */
export function toSafeAsciiFilename(name = "document.pdf", fallbackExt = ".pdf") {
  const ascii = sanitizeFilename(name, fallbackExt)
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/[;"]/g, "_")
    .replace(/_+/g, "_")
    .trim();
  if (!ascii || ascii === "_" || ascii === ".") {
    return `document${fallbackExt}`;
  }
  return ascii;
}

/**
 * Build an RFC 6266 / RFC 5987 safe Content-Disposition header value that never throws ERR_INVALID_CHAR.
 */
export function buildContentDisposition(type = "inline", filename = "document.pdf", fallbackExt = ".pdf") {
  const dispType = type === "attachment" ? "attachment" : "inline";
  const asciiName = toSafeAsciiFilename(filename, fallbackExt);
  const utf8Name = sanitizeFilename(filename, fallbackExt);
  const encodedUtf8 = encodeURIComponent(utf8Name).replace(/'/g, "%27");
  return `${dispType}; filename="${asciiName}"; filename*=UTF-8''${encodedUtf8}`;
}

/**
 * Validate PDF magic bytes (%PDF-) near the start of a Buffer (allowing leading whitespace/BOM).
 */
export function isPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  const headerSlice = buffer.subarray(0, Math.min(1024, buffer.length)).toString("latin1");
  return headerSlice.includes("%PDF-");
}

/**
 * Detect image type from magic bytes (PNG, JPEG, WebP). Returns 'png' | 'jpg' | 'webp' | null.
 */
export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpg";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  return null;
}

export async function assertValidPdfFile(filePath) {
  const handle = await fs.open(filePath, "r");
  try {
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await fs.read(handle, buf, 0, 1024, 0);
    if (!isPdfBuffer(buf.subarray(0, bytesRead))) {
      throw new ApiError(400, "Invalid PDF file: missing %PDF header signature");
    }
  } finally {
    await fs.close(handle);
  }
}

export async function assertValidImageFile(filePath) {
  const handle = await fs.open(filePath, "r");
  try {
    const buf = Buffer.alloc(32);
    const { bytesRead } = await fs.read(handle, buf, 0, 32, 0);
    const type = detectImageType(buf.subarray(0, bytesRead));
    if (!type) {
      throw new ApiError(400, "Invalid image file: only PNG, JPEG, and WebP are supported");
    }
    return type;
  } finally {
    await fs.close(handle);
  }
}

export async function removeTempFile(filePath) {
  if (!filePath) return;
  try {
    await fs.remove(filePath);
  } catch {
    // Ignore cleanup errors
  }
}
