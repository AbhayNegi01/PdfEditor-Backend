import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { detectImageType } from "./fileValidation.js";

/**
 * Parse a #RRGGBB or #RGB hex string into pdf-lib rgb(0..1, 0..1, 0..1).
 */
export function hexToRgb(hex, fallback = { r: 0, g: 0, b: 0 }) {
  if (!hex || typeof hex !== "string") {
    return rgb(fallback.r, fallback.g, fallback.b);
  }
  const clean = hex.trim().replace(/^#/, "");
  let full = clean;
  if (clean.length === 3) {
    full = clean
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return rgb(fallback.r, fallback.g, fallback.b);
  }
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

/**
 * Get visual page dimensions accounting for PDF page rotation (90/270 swap width & height).
 */
export function getEffectivePageDimensions(page) {
  const { width, height } = page.getSize();
  const angle = ((page.getRotation()?.angle || 0) % 360 + 360) % 360;
  if (angle === 90 || angle === 270) {
    return { width: height, height: width, mediaWidth: width, mediaHeight: height, angle };
  }
  return { width, height, mediaWidth: width, mediaHeight: height, angle };
}

/**
 * Convert a top-left visual box (x, y, width, height in PDF points)
 * to pdf-lib bottom-left MediaBox coordinates + extra draw rotation.
 */
export function visualBoxToPdfCoords(box, pageInfo) {
  const { x, y, width, height, rotation = 0 } = box;
  const { mediaWidth, mediaHeight, angle } = pageInfo;

  // Map top-left visual rectangle into pdf-lib bottom-left unrotated MediaBox coordinates
  if (angle === 0) {
    return {
      x,
      y: mediaHeight - y - height,
      width,
      height,
      drawRotation: -rotation,
    };
  }
  if (angle === 90) {
    return {
      x: y,
      y: x,
      width: height,
      height: width,
      drawRotation: 90 - rotation,
    };
  }
  if (angle === 180) {
    return {
      x: mediaWidth - x - width,
      y,
      width,
      height,
      drawRotation: 180 - rotation,
    };
  }
  // angle === 270
  return {
    x: mediaWidth - y - height,
    y: mediaHeight - x - width,
    width: height,
    height: width,
    drawRotation: 270 - rotation,
  };
}

/**
 * Parse a data URL (data:image/png;base64,...) or remote URL into an embedded pdf-lib image.
 */
async function embedImageSource(pdfDoc, source) {
  if (!source || typeof source !== "string") return null;

  let bytes;
  let kind = null;

  if (source.startsWith("data:image/")) {
    const match = source.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
    if (!match) return null;
    bytes = Buffer.from(match[2], "base64");
    kind = detectImageType(bytes);
  } else if (source.startsWith("https://") || source.startsWith("http://")) {
    const res = await fetch(source);
    if (!res.ok) return null;
    bytes = Buffer.from(await res.arrayBuffer());
    kind = detectImageType(bytes);
  } else {
    return null;
  }

  if (!bytes || !kind) return null;
  if (kind === "png") {
    return pdfDoc.embedPng(bytes);
  }
  if (kind === "jpg") {
    return pdfDoc.embedJpg(bytes);
  }
  // pdf-lib does not natively embed WebP; caller converts WebP on client or uploads PNG/JPEG
  return null;
}

const FONT_MAP = {
  Helvetica: StandardFonts.Helvetica,
  TimesRoman: StandardFonts.TimesRoman,
  Courier: StandardFonts.Courier,
};

/**
 * Normalize common Unicode punctuation and strip characters unsupported by WinAnsi StandardFonts
 * so pdf-lib drawText never throws during PDF export.
 */
function toWinAnsiSafeText(raw, font) {
  const normalized = String(raw || "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "*")
    .replace(/\u20B9/g, "Rs.")
    .replace(/\u00A0/g, " ");

  try {
    font.encodeText(normalized);
    return normalized;
  } catch {
    let out = "";
    for (const ch of normalized) {
      if (ch === "\n" || ch === "\r" || ch === "\t") {
        out += ch;
        continue;
      }
      try {
        font.encodeText(ch);
        out += ch;
      } catch {
        // Skip unsupported glyph (e.g. emoji)
      }
    }
    return out;
  }
}

export async function getPdfMetadata(pdfBuffer) {
  const pdfDoc = await PDFDocument.load(pdfBuffer);
  const pages = pdfDoc.getPages();
  return {
    pageCount: pages.length,
    pages: pages.map((page, index) => {
      const dims = getEffectivePageDimensions(page);
      return {
        pageNumber: index + 1,
        width: dims.width,
        height: dims.height,
        rotation: dims.angle,
      };
    }),
  };
}

/**
 * Render all fields, values, styles, images, and signatures onto a PDF buffer.
 */
export async function exportPdfWithFields(pdfBuffer, fields = [], options = {}) {
  const { coordinateSpace = "pdfPoints", signatureLookup = new Map() } = options;
  const pdfDoc = await PDFDocument.load(pdfBuffer);
  const embeddedFonts = {
    Helvetica: await pdfDoc.embedFont(FONT_MAP.Helvetica),
    TimesRoman: await pdfDoc.embedFont(FONT_MAP.TimesRoman),
    Courier: await pdfDoc.embedFont(FONT_MAP.Courier),
  };

  const pageCount = pdfDoc.getPageCount();

  for (const field of fields) {
    const pageIndex = Math.max(0, (Number(field.pageNumber) || 1) - 1);
    if (pageIndex >= pageCount) continue;

    const page = pdfDoc.getPage(pageIndex);
    const pageInfo = getEffectivePageDimensions(page);

    const scaleFromLegacy = coordinateSpace === "legacy800" ? pageInfo.width / 800 : 1;
    const visualX = (Number(field.position?.x) || 0) * scaleFromLegacy;
    const visualY = (Number(field.position?.y) || 0) * scaleFromLegacy;
    const visualW = Math.max(10, (Number(field.width) || 150) * scaleFromLegacy);
    const visualH = Math.max(10, (Number(field.height) || 32) * scaleFromLegacy);

    const style = field.style || {};
    const fontFamily = embeddedFonts[style.fontFamily] ? style.fontFamily : "Helvetica";
    const font = embeddedFonts[fontFamily];
    const fontSize = Math.max(6, Math.min(72, Number(style.fontSize) || 12));
    const textColor = hexToRgb(style.textColor, { r: 0.07, g: 0.09, b: 0.15 });
    const bgColor =
      style.backgroundColor && style.backgroundColor !== "transparent"
        ? hexToRgb(style.backgroundColor, { r: 1, g: 1, b: 1 })
        : null;
    const borderColor =
      style.borderWidth > 0 && style.borderColor && style.borderColor !== "transparent"
        ? hexToRgb(style.borderColor, { r: 0.8, g: 0.84, b: 0.88 })
        : null;
    const borderWidth = Math.max(0, Number(style.borderWidth) || 0);
    const opacity = Math.max(0.1, Math.min(1, Number(style.opacity) || 1));

    // For simplicity and exact visual fidelity on unrotated/rotated pages
    const x = visualX;
    const y = pageInfo.height - visualY - visualH;

    // Draw background/border box for text/date/dropdown/checkbox/radio
    if (field.fieldType !== "signature" && field.fieldType !== "image") {
      if (bgColor || borderColor) {
        page.drawRectangle({
          x,
          y,
          width: visualW,
          height: visualH,
          ...(bgColor ? { color: bgColor } : {}),
          ...(borderColor ? { borderColor, borderWidth } : {}),
          opacity,
        });
      }
    } else if (borderColor && borderWidth > 0) {
      page.drawRectangle({
        x,
        y,
        width: visualW,
        height: visualH,
        borderColor,
        borderWidth,
        opacity,
      });
    }

    if (field.fieldType === "text" || field.fieldType === "date" || field.fieldType === "dropdown") {
      const rawText = toWinAnsiSafeText(
        field.value !== undefined && field.value !== null && String(field.value) !== ""
          ? String(field.value)
          : String(field.defaultValue || ""),
        font
      );

      if (rawText) {
        const paddingX = 6;
        const textWidth = font.widthOfTextAtSize(rawText, fontSize);
        let textX = x + paddingX;
        if (style.textAlign === "center") {
          textX = x + Math.max(paddingX, (visualW - textWidth) / 2);
        } else if (style.textAlign === "right") {
          textX = x + Math.max(paddingX, visualW - textWidth - paddingX);
        }

        const textY = Math.max(y + 4, y + visualH - fontSize - 6);
        page.drawText(rawText, {
          x: textX,
          y: textY,
          size: fontSize,
          font,
          color: textColor,
          maxWidth: Math.max(10, visualW - paddingX * 2),
          lineHeight: fontSize * 1.25,
          opacity,
        });
      }
    } else if (field.fieldType === "checkbox" || field.fieldType === "radio") {
      const isChecked = String(field.value) === "true" || field.value === true;
      const boxSize = Math.max(8, Math.min(16, visualH - 8, fontSize + 2));
      const boxX = x + 6;
      const boxY = y + (visualH - boxSize) / 2;

      if (field.fieldType === "checkbox") {
        page.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxSize,
          height: boxSize,
          borderColor: textColor,
          borderWidth: 1.2,
          color: rgb(1, 1, 1),
          opacity,
        });
        if (isChecked) {
          page.drawLine({
            start: { x: boxX + boxSize * 0.2, y: boxY + boxSize * 0.5 },
            end: { x: boxX + boxSize * 0.45, y: boxY + boxSize * 0.22 },
            thickness: 1.5,
            color: textColor,
          });
          page.drawLine({
            start: { x: boxX + boxSize * 0.43, y: boxY + boxSize * 0.22 },
            end: { x: boxX + boxSize * 0.82, y: boxY + boxSize * 0.78 },
            thickness: 1.5,
            color: textColor,
          });
        }
      } else {
        const cx = boxX + boxSize / 2;
        const cy = boxY + boxSize / 2;
        page.drawEllipse({
          x: cx,
          y: cy,
          xScale: boxSize / 2,
          yScale: boxSize / 2,
          borderColor: textColor,
          borderWidth: 1.2,
          color: rgb(1, 1, 1),
          opacity,
        });
        if (isChecked) {
          const dotR = Math.max(2, boxSize * 0.26);
          page.drawEllipse({
            x: cx,
            y: cy,
            xScale: dotR,
            yScale: dotR,
            color: textColor,
          });
        }
      }

      const labelText = toWinAnsiSafeText(field.label || "", font);
      if (labelText) {
        page.drawText(labelText, {
          x: boxX + boxSize + 6,
          y: boxY + (boxSize - fontSize) / 2 + 1,
          size: fontSize,
          font,
          color: textColor,
          maxWidth: Math.max(10, visualW - (boxSize + 18)),
          opacity,
        });
      }
    } else if (field.fieldType === "signature" || field.fieldType === "image") {
      let imageSource = field.imageData;
      if (!imageSource && field.signatureId && signatureLookup.has(String(field.signatureId))) {
        imageSource = signatureLookup.get(String(field.signatureId));
      }
      if (imageSource) {
        const embedded = await embedImageSource(pdfDoc, imageSource);
        if (embedded) {
          // Fit image preserving aspect ratio inside field bounds
          const aspect = embedded.width / embedded.height;
          let drawW = visualW;
          let drawH = drawW / aspect;
          if (drawH > visualH) {
            drawH = visualH;
            drawW = drawH * aspect;
          }
          const offsetX = x + (visualW - drawW) / 2;
          const offsetY = y + (visualH - drawH) / 2;
          page.drawImage(embedded, {
            x: offsetX,
            y: offsetY,
            width: drawW,
            height: drawH,
            opacity,
          });
        }
      }
    }
  }

  return Buffer.from(await pdfDoc.save({ useObjectStreams: true }));
}

/**
 * Apply multi-page operations (rotate, reorder, delete, duplicate) to a PDF buffer
 * and remap field pageNumber references accordingly.
 *
 * operations: Array of { type: 'rotate' | 'delete' | 'duplicate' | 'reorder', ... }
 * Or unified final descriptor:
 *   pagePlan: [{ sourcePage: 1-based number, rotateDelta: 0|90|180|270 }]
 */
export async function applyPagePlan(pdfBuffer, pagePlan = [], existingFields = []) {
  const srcDoc = await PDFDocument.load(pdfBuffer);
  const srcCount = srcDoc.getPageCount();

  if (!Array.isArray(pagePlan) || pagePlan.length === 0) {
    throw new Error("A PDF must contain at least one page.");
  }

  const outDoc = await PDFDocument.create();
  const sourceIndices = pagePlan.map((item) => {
    const idx = Number(item.sourcePage) - 1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= srcCount) {
      throw new Error(`Invalid source page number: ${item.sourcePage}`);
    }
    return idx;
  });

  const copiedPages = await outDoc.copyPages(srcDoc, sourceIndices);
  const sourceToTargetPages = new Map();

  for (let targetIndex = 0; targetIndex < copiedPages.length; targetIndex++) {
    const page = copiedPages[targetIndex];
    const item = pagePlan[targetIndex];
    const currentRotation = ((page.getRotation()?.angle || 0) % 360 + 360) % 360;
    const delta = Number(item.rotateDelta) || 0;
    const targetAngle = ((currentRotation + delta) % 360 + 360) % 360;

    if (delta !== 0 && targetAngle !== 0) {
      // Bake rotation into an unrotated vector page so coordinates stay simple & crisp
      const srcPage = srcDoc.getPage(sourceIndices[targetIndex]);
      const { width: w, height: h } = srcPage.getSize();
      const hasContents = Boolean(srcPage.node.Contents());
      if (!hasContents) {
        if (targetAngle === 90 || targetAngle === 270) {
          outDoc.addPage([h, w]);
        } else {
          outDoc.addPage([w, h]);
        }
      } else {
        const embedded = await outDoc.embedPage(srcPage);
        let newPage;
        if (targetAngle === 90) {
          newPage = outDoc.addPage([h, w]);
          newPage.drawPage(embedded, { x: 0, y: w, rotate: degrees(-90) });
        } else if (targetAngle === 180) {
          newPage = outDoc.addPage([w, h]);
          newPage.drawPage(embedded, { x: w, y: h, rotate: degrees(180) });
        } else {
          // 270
          newPage = outDoc.addPage([h, w]);
          newPage.drawPage(embedded, { x: h, y: 0, rotate: degrees(90) });
        }
      }
    } else {
      if (delta !== 0) {
        page.setRotation(degrees(0));
      }
      outDoc.addPage(page);
    }

    const srcPageNum = Number(item.sourcePage);
    if (!sourceToTargetPages.has(srcPageNum)) {
      sourceToTargetPages.set(srcPageNum, []);
    }
    sourceToTargetPages.get(srcPageNum).push(targetIndex + 1);
  }

  // Remap fields to new page numbers; duplicated pages duplicate fields onto each copy
  const updatedFields = [];
  for (const field of existingFields) {
    const targetPageNums = sourceToTargetPages.get(Number(field.pageNumber));
    if (!targetPageNums || targetPageNums.length === 0) {
      // Page was deleted -> drop fields on that page
      continue;
    }
    targetPageNums.forEach((targetPageNum, copyIdx) => {
      const cloned = typeof field.toObject === "function" ? field.toObject() : { ...field };
      if (copyIdx > 0) {
        delete cloned._id;
      }
      cloned.pageNumber = targetPageNum;
      updatedFields.push(cloned);
    });
  }

  const outBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBuffer: Buffer.from(outBytes),
    pageCount: outDoc.getPageCount(),
    fields: updatedFields,
  };
}

/**
 * Extract specific 1-based pages from a PDF buffer into a new PDF buffer.
 */
export async function extractPdfPages(pdfBuffer, pageNumbers = []) {
  const srcDoc = await PDFDocument.load(pdfBuffer);
  const total = srcDoc.getPageCount();
  const indices = pageNumbers.map((num) => {
    const idx = Number(num) - 1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= total) {
      throw new Error(`Page ${num} is out of bounds (1-${total})`);
    }
    return idx;
  });

  if (indices.length === 0) {
    throw new Error("Select at least one page to extract");
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, indices);
  copied.forEach((page) => outDoc.addPage(page));

  return Buffer.from(await outDoc.save({ useObjectStreams: true }));
}

/**
 * Merge multiple PDF buffers in sequence.
 */
export async function mergePdfBuffers(buffers = []) {
  if (buffers.length < 2) {
    throw new Error("At least two PDF files are required to merge");
  }
  const mergedDoc = await PDFDocument.create();
  for (const buf of buffers) {
    const doc = await PDFDocument.load(buf);
    const copied = await mergedDoc.copyPages(doc, doc.getPageIndices());
    copied.forEach((page) => mergedDoc.addPage(page));
  }
  return {
    pdfBuffer: Buffer.from(await mergedDoc.save({ useObjectStreams: true })),
    pageCount: mergedDoc.getPageCount(),
  };
}

/**
 * Parse page range strings like "1-3, 5, 7-9" into sorted unique 1-based page arrays per group.
 */
export function parsePageRangeGroups(rangeString, totalPages) {
  const parts = String(rangeString || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    throw new Error("Please provide page ranges (e.g. '1-2, 3-5')");
  }

  const groups = [];
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p < 1 || p > totalPages) {
        throw new Error(`Page ${p} is out of bounds (1-${totalPages})`);
      }
      groups.push([p]);
    } else if (/^(\d+)\s*-\s*(\d+)$/.test(part)) {
      const [, startStr, endStr] = part.match(/^(\d+)\s*-\s*(\d+)$/);
      const start = Number(startStr);
      const end = Number(endStr);
      if (start < 1 || end > totalPages || start > end) {
        throw new Error(`Invalid page range "${part}" for ${totalPages}-page PDF`);
      }
      const pages = [];
      for (let i = start; i <= end; i++) pages.push(i);
      groups.push(pages);
    } else {
      throw new Error(`Invalid range syntax: "${part}"`);
    }
  }
  return groups;
}

/**
 * Split a PDF into multiple PDF buffers according to page range groups or fixed chunk size.
 */
export async function splitPdfBuffer(pdfBuffer, { mode = "ranges", ranges = "", everyN = 1 }) {
  const srcDoc = await PDFDocument.load(pdfBuffer);
  const totalPages = srcDoc.getPageCount();

  let groups = [];
  if (mode === "everyN") {
    const step = Math.max(1, Number(everyN) || 1);
    for (let i = 1; i <= totalPages; i += step) {
      const chunk = [];
      for (let j = i; j < i + step && j <= totalPages; j++) {
        chunk.push(j);
      }
      groups.push(chunk);
    }
  } else {
    groups = parsePageRangeGroups(ranges, totalPages);
  }

  const outputs = [];
  for (let i = 0; i < groups.length; i++) {
    const pages = groups[i];
    const partDoc = await PDFDocument.create();
    const copied = await partDoc.copyPages(
      srcDoc,
      pages.map((p) => p - 1)
    );
    copied.forEach((p) => partDoc.addPage(p));
    outputs.push({
      index: i + 1,
      pages,
      pageCount: pages.length,
      buffer: Buffer.from(await partDoc.save({ useObjectStreams: true })),
    });
  }

  return outputs;
}

/**
 * Optimize/compress a PDF structure using pdf-lib object streams & metadata cleanup.
 */
export async function compressPdfBuffer(pdfBuffer, { stripMetadata = true } = {}) {
  const srcDoc = await PDFDocument.load(pdfBuffer, { updateMetadata: false });
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
  copied.forEach((page) => outDoc.addPage(page));

  if (!stripMetadata) {
    const title = srcDoc.getTitle();
    if (title) outDoc.setTitle(title);
  }

  const compressed = Buffer.from(
    await outDoc.save({
      useObjectStreams: true,
      addDefaultPage: false,
      objectsPerTick: 50,
    })
  );

  // Preserve original if structural re-serialization isn't smaller
  const finalBuffer = compressed.length < pdfBuffer.length ? compressed : pdfBuffer;
  return {
    pdfBuffer: finalBuffer,
    originalSize: pdfBuffer.length,
    compressedSize: finalBuffer.length,
    pageCount: outDoc.getPageCount(),
  };
}

/**
 * Convert an array of { buffer, type: 'png' | 'jpg' } into a single PDF document.
 */
export async function imagesToPdfBuffer(images = [], { pageSize = "fit", margin = 24 } = {}) {
  if (!images || images.length === 0) {
    throw new Error("At least one PNG or JPEG image is required");
  }

  const PRESETS = {
    a4: [595.28, 841.89],
    letter: [612, 792],
  };

  const pdfDoc = await PDFDocument.create();
  for (const item of images) {
    const embedded =
      item.type === "png"
        ? await pdfDoc.embedPng(item.buffer)
        : await pdfDoc.embedJpg(item.buffer);

    if (pageSize === "fit") {
      const page = pdfDoc.addPage([embedded.width, embedded.height]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: embedded.width,
        height: embedded.height,
      });
    } else {
      const [pw, ph] = PRESETS[pageSize] || PRESETS.a4;
      const page = pdfDoc.addPage([pw, ph]);
      const availW = pw - margin * 2;
      const availH = ph - margin * 2;
      const scale = Math.min(availW / embedded.width, availH / embedded.height, 1);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      page.drawImage(embedded, {
        x: (pw - drawW) / 2,
        y: (ph - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    }
  }

  return {
    pdfBuffer: Buffer.from(await pdfDoc.save({ useObjectStreams: true })),
    pageCount: pdfDoc.getPageCount(),
  };
}
