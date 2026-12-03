import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  applyPagePlan,
  compressPdfBuffer,
  exportPdfWithFields,
  extractPdfPages,
  getPdfMetadata,
  imagesToPdfBuffer,
  mergePdfBuffers,
  splitPdfBuffer,
} from "../src/utils/pdfService.js";
import {
  buildContentDisposition,
  decodeUploadFilename,
  detectImageType,
  isPdfBuffer,
  sanitizeFilename,
} from "../src/utils/fileValidation.js";

// Valid 1x1 transparent PNG
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;

async function makeSamplePdf(pageCount = 2) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([600, 800]);
    page.drawText(`Sample Page ${i + 1}`, { x: 50, y: 700, size: 18 });
  }
  return Buffer.from(await doc.save());
}

describe("fileValidation", () => {
  it("validates PDF magic bytes and rejects plain text", async () => {
    const pdfBuf = await makeSamplePdf(1);
    expect(isPdfBuffer(pdfBuf)).toBe(true);
    expect(isPdfBuffer(Buffer.from("not a pdf file"))).toBe(false);
  });

  it("detects PNG magic bytes", () => {
    const pngBuf = Buffer.from(SAMPLE_PNG_BASE64, "base64");
    expect(detectImageType(pngBuf)).toBe("png");
    expect(detectImageType(Buffer.from("hello world"))).toBeNull();
  });

  it("sanitizes dangerous filenames and builds ASCII-safe Content-Disposition for Unicode/mojibake names", () => {
    expect(sanitizeFilename("../../evil\r\nname?.pdf")).toBe("evil__name_.pdf");
    const mojibake = "ðŸš¨ ð\x9D\x97\x96â€”test.pdf";
    const header = buildContentDisposition("inline", mojibake);
    // Must contain only valid HTTP header ASCII characters
    expect(/^[\x20-\x7E]+$/.test(header)).toBe(true);
    expect(decodeUploadFilename(Buffer.from("🚨 Resume — 2026.pdf", "utf8").toString("latin1"))).toBe(
      "🚨 Resume — 2026.pdf"
    );
  });
});

describe("pdfService", () => {
  it("extracts accurate page count and dimensions", async () => {
    const buf = await makeSamplePdf(3);
    const meta = await getPdfMetadata(buf);
    expect(meta.pageCount).toBe(3);
    expect(meta.pages[0]).toMatchObject({ pageNumber: 1, width: 600, height: 800 });
  });

  it("exports PDF with text, checkbox, radio, dropdown, date, signature, and image fields", async () => {
    const buf = await makeSamplePdf(2);
    const fields = [
      {
        fieldType: "text",
        pageNumber: 1,
        position: { x: 40, y: 50 },
        width: 200,
        height: 36,
        value: "Jane Doe",
        style: { fontSize: 14, fontFamily: "Helvetica", textColor: "#111827" },
      },
      {
        fieldType: "date",
        pageNumber: 1,
        position: { x: 40, y: 100 },
        width: 150,
        height: 32,
        value: "2026-12-03",
      },
      {
        fieldType: "checkbox",
        pageNumber: 1,
        position: { x: 40, y: 150 },
        width: 140,
        height: 28,
        label: "I agree",
        value: "true",
      },
      {
        fieldType: "radio",
        pageNumber: 1,
        position: { x: 40, y: 190 },
        width: 140,
        height: 28,
        label: "Option A",
        value: "true",
      },
      {
        fieldType: "dropdown",
        pageNumber: 2,
        position: { x: 60, y: 60 },
        width: 180,
        height: 34,
        value: "Pro Plan",
        options: ["Free", "Pro Plan"],
      },
      {
        fieldType: "signature",
        pageNumber: 2,
        position: { x: 60, y: 120 },
        width: 180,
        height: 70,
        imageData: SAMPLE_PNG_DATA_URL,
      },
      {
        fieldType: "image",
        pageNumber: 2,
        position: { x: 60, y: 210 },
        width: 120,
        height: 120,
        imageData: SAMPLE_PNG_DATA_URL,
      },
    ];

    const exported = await exportPdfWithFields(buf, fields);
    expect(isPdfBuffer(exported)).toBe(true);
    const loaded = await PDFDocument.load(exported);
    expect(loaded.getPageCount()).toBe(2);
    // Exported bytes should differ and include embedded content
    expect(exported.length).toBeGreaterThan(buf.length);

    // Verify non-WinAnsi characters (₹, em-dash, emojis) do not crash PDF export
    const unicodeExport = await exportPdfWithFields(buf, [
      {
        fieldType: "text",
        pageNumber: 1,
        position: { x: 20, y: 20 },
        width: 200,
        height: 40,
        value: "Total: ₹5,000 — “Approved” 🚀",
      },
    ]);
    expect(isPdfBuffer(unicodeExport)).toBe(true);
  });

  it("applies page reorder, duplicate, delete, rotation and remaps fields", async () => {
    const buf = await makeSamplePdf(3);
    const fields = [
      { fieldType: "text", pageNumber: 1, position: { x: 10, y: 10 }, width: 100, height: 30, value: "P1" },
      { fieldType: "text", pageNumber: 2, position: { x: 20, y: 20 }, width: 100, height: 30, value: "P2" },
      { fieldType: "text", pageNumber: 3, position: { x: 30, y: 30 }, width: 100, height: 30, value: "P3" },
    ];

    // Delete page 2, duplicate page 1, rotate page 3 by 90 deg, put page 3 first
    const result = await applyPagePlan(
      buf,
      [
        { sourcePage: 3, rotateDelta: 90 },
        { sourcePage: 1, rotateDelta: 0 },
        { sourcePage: 1, rotateDelta: 0 },
      ],
      fields
    );

    expect(result.pageCount).toBe(3);
    const loaded = await PDFDocument.load(result.pdfBuffer);
    // Page 1 of output was 600x800 rotated 90 deg -> baked to 800x600
    expect(loaded.getPage(0).getSize()).toEqual({ width: 800, height: 600 });
    expect(result.fields).toHaveLength(3); // P2 dropped, P3->1, P1->2 and P1->3
    expect(result.fields.map((f) => ({ v: f.value, p: f.pageNumber }))).toEqual([
      { v: "P1", p: 2 },
      { v: "P1", p: 3 },
      { v: "P3", p: 1 },
    ]);
  });

  it("merges, splits, extracts, compresses, and converts images to PDF", async () => {
    const a = await makeSamplePdf(2);
    const b = await makeSamplePdf(1);

    const merged = await mergePdfBuffers([a, b]);
    expect(merged.pageCount).toBe(3);

    const extracted = await extractPdfPages(merged.pdfBuffer, [1, 3]);
    expect((await getPdfMetadata(extracted)).pageCount).toBe(2);

    const splits = await splitPdfBuffer(merged.pdfBuffer, { mode: "ranges", ranges: "1-2, 3" });
    expect(splits).toHaveLength(2);
    expect(splits[0].pageCount).toBe(2);
    expect(splits[1].pageCount).toBe(1);

    const compressed = await compressPdfBuffer(merged.pdfBuffer);
    expect(compressed.pageCount).toBe(3);
    expect(isPdfBuffer(compressed.pdfBuffer)).toBe(true);

    const pngBuf = Buffer.from(SAMPLE_PNG_BASE64, "base64");
    const imgPdf = await imagesToPdfBuffer([{ type: "png", buffer: pngBuf }], { pageSize: "a4" });
    expect(imgPdf.pageCount).toBe(1);
    expect(isPdfBuffer(imgPdf.pdfBuffer)).toBe(true);
  });
});
