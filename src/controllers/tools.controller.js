import fs from "fs-extra";
import os from "os";
import path from "path";
import crypto from "crypto";
import JSZip from "jszip";
import { Pdf } from "../models/pdf.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import asyncHandler from "../utils/asyncHandler.js";
import {
  assertValidImageFile,
  assertValidPdfFile,
  buildContentDisposition,
  decodeUploadFilename,
  removeTempFile,
  sanitizeFilename,
  toSafeAsciiFilename,
} from "../utils/fileValidation.js";
import {
  compressPdfBuffer,
  imagesToPdfBuffer,
  mergePdfBuffers,
  splitPdfBuffer,
} from "../utils/pdfService.js";
import {
  fetchBufferFromCloudinaryUrl,
  uploadOnCloudinary,
} from "../utils/cloudinary.js";

async function cleanupUploadedFiles(files = []) {
  await Promise.all(files.map((f) => removeTempFile(f?.path)));
}

async function saveBufferToWorkspace(buffer, name, pageCount, userId) {
  const safeName = sanitizeFilename(name);
  const finalName = safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf`;
  const tempPath = path.join(
    os.tmpdir(),
    "pdfease-uploads",
    `${Date.now()}-${crypto.randomBytes(6).toString("hex")}-${toSafeAsciiFilename(finalName)}`
  );
  await fs.ensureDir(path.dirname(tempPath));
  await fs.writeFile(tempPath, buffer);
  const uploaded = await uploadOnCloudinary(tempPath);
  if (!uploaded) {
    throw new ApiError(502, "Failed to upload processed PDF to cloud storage");
  }
  return Pdf.create({
    owner: userId,
    name: finalName,
    status: "draft",
    pageCount,
    fileSize: buffer.length,
    coordinateSpace: "pdfPoints",
    pdfUrl: uploaded.url,
    publicId: uploaded.publicId,
    fields: [],
  });
}

export const mergePdfs = asyncHandler(async (req, res) => {
  const files = req.files || [];
  try {
    let buffers = [];
    if (files.length >= 2) {
      for (const file of files) {
        await assertValidPdfFile(file.path);
        buffers.push(await fs.readFile(file.path));
      }
    } else if (req.body?.pdfIds) {
      const pdfIds = Array.isArray(req.body.pdfIds)
        ? req.body.pdfIds
        : JSON.parse(req.body.pdfIds);
      if (!Array.isArray(pdfIds) || pdfIds.length < 2) {
        throw new ApiError(400, "Select at least 2 PDFs to merge");
      }
      const docs = await Pdf.find({ _id: { $in: pdfIds }, owner: req.user._id });
      const docMap = new Map(docs.map((d) => [d._id.toString(), d]));
      for (const id of pdfIds) {
        const doc = docMap.get(String(id));
        if (!doc) throw new ApiError(404, `PDF ${id} not found`);
        buffers.push(await fetchBufferFromCloudinaryUrl(doc.pdfUrl));
      }
    } else {
      throw new ApiError(400, "Provide at least 2 PDF files to merge");
    }

    const result = await mergePdfBuffers(buffers);
    const outName = sanitizeFilename(req.body?.outputName || "merged-document.pdf");
    const finalName = outName.endsWith(".pdf") ? outName : `${outName}.pdf`;

    if (String(req.body?.saveToWorkspace) === "true" || req.body?.saveToWorkspace === true) {
      const saved = await saveBufferToWorkspace(
        result.pdfBuffer,
        finalName,
        result.pageCount,
        req.user._id
      );
      return res
        .status(201)
        .json(new ApiResponse(201, saved, "Merged PDF saved to workspace"));
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", buildContentDisposition("attachment", finalName));
    res.setHeader("Content-Length", result.pdfBuffer.length);
    return res.status(200).send(result.pdfBuffer);
  } finally {
    await cleanupUploadedFiles(files);
  }
});

export const splitPdf = asyncHandler(async (req, res) => {
  const file = req.file;
  try {
    let sourceBuffer;
    let baseName = "split-document";

    if (file?.path) {
      await assertValidPdfFile(file.path);
      sourceBuffer = await fs.readFile(file.path);
      baseName = sanitizeFilename(decodeUploadFilename(file.originalname)).replace(/\.pdf$/i, "");
    } else if (req.body?.pdfId) {
      const doc = await Pdf.findOne({ _id: req.body.pdfId, owner: req.user._id });
      if (!doc) throw new ApiError(404, "PDF not found");
      sourceBuffer = await fetchBufferFromCloudinaryUrl(doc.pdfUrl);
      baseName = doc.name.replace(/\.pdf$/i, "");
    } else {
      throw new ApiError(400, "Provide a PDF file or workspace document");
    }

    const mode = req.body?.mode === "everyN" ? "everyN" : "ranges";
    const ranges = req.body?.ranges || "";
    const everyN = Number(req.body?.everyN) || 1;

    let parts;
    try {
      parts = await splitPdfBuffer(sourceBuffer, { mode, ranges, everyN });
    } catch (err) {
      throw new ApiError(400, err.message || "Invalid split parameters");
    }

    if (String(req.body?.saveToWorkspace) === "true" || req.body?.saveToWorkspace === true) {
      const savedDocs = [];
      for (const part of parts) {
        const saved = await saveBufferToWorkspace(
          part.buffer,
          `${baseName}-part-${part.index}.pdf`,
          part.pageCount,
          req.user._id
        );
        savedDocs.push(saved);
      }
      return res
        .status(201)
        .json(new ApiResponse(201, savedDocs, `Saved ${savedDocs.length} split PDFs to workspace`));
    }

    if (parts.length === 1) {
      const single = parts[0];
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        buildContentDisposition("attachment", `${baseName}-part-1.pdf`)
      );
      res.setHeader("Content-Length", single.buffer.length);
      return res.status(200).send(single.buffer);
    }

    const zip = new JSZip();
    for (const part of parts) {
      zip.file(`${toSafeAsciiFilename(baseName, "")}-part-${part.index}.pdf`, part.buffer);
    }
    const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      buildContentDisposition("attachment", `${baseName}-split.zip`, ".zip")
    );
    res.setHeader("Content-Length", zipBuffer.length);
    return res.status(200).send(zipBuffer);
  } finally {
    await removeTempFile(file?.path);
  }
});

export const compressPdf = asyncHandler(async (req, res) => {
  const file = req.file;
  try {
    let sourceBuffer;
    let baseName = "compressed";

    if (file?.path) {
      await assertValidPdfFile(file.path);
      sourceBuffer = await fs.readFile(file.path);
      baseName = sanitizeFilename(decodeUploadFilename(file.originalname)).replace(/\.pdf$/i, "");
    } else if (req.body?.pdfId) {
      const doc = await Pdf.findOne({ _id: req.body.pdfId, owner: req.user._id });
      if (!doc) throw new ApiError(404, "PDF not found");
      sourceBuffer = await fetchBufferFromCloudinaryUrl(doc.pdfUrl);
      baseName = doc.name.replace(/\.pdf$/i, "");
    } else {
      throw new ApiError(400, "Provide a PDF file or workspace document");
    }

    const result = await compressPdfBuffer(sourceBuffer, {
      stripMetadata: req.body?.stripMetadata !== "false",
    });

    const outName = `${baseName}-compressed.pdf`;
    if (String(req.body?.saveToWorkspace) === "true" || req.body?.saveToWorkspace === true) {
      const saved = await saveBufferToWorkspace(
        result.pdfBuffer,
        outName,
        result.pageCount,
        req.user._id
      );
      return res.status(201).json(
        new ApiResponse(
          201,
          {
            document: saved,
            originalSize: result.originalSize,
            compressedSize: result.compressedSize,
          },
          "Compressed PDF saved to workspace"
        )
      );
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", buildContentDisposition("attachment", outName));
    res.setHeader("X-Original-Size", String(result.originalSize));
    res.setHeader("X-Compressed-Size", String(result.compressedSize));
    res.setHeader("Access-Control-Expose-Headers", "X-Original-Size, X-Compressed-Size");
    res.setHeader("Content-Length", result.pdfBuffer.length);
    return res.status(200).send(result.pdfBuffer);
  } finally {
    await removeTempFile(file?.path);
  }
});

export const imagesToPdf = asyncHandler(async (req, res) => {
  const files = req.files || [];
  try {
    if (files.length === 0) {
      throw new ApiError(400, "Upload at least one PNG or JPEG image");
    }

    const images = [];
    for (const file of files) {
      const kind = await assertValidImageFile(file.path);
      if (kind !== "png" && kind !== "jpg") {
        throw new ApiError(
          400,
          `Image "${sanitizeFilename(decodeUploadFilename(file.originalname))}" is WebP; please upload PNG or JPEG images`
        );
      }
      images.push({
        type: kind,
        buffer: await fs.readFile(file.path),
      });
    }

    const pageSize = ["fit", "a4", "letter"].includes(req.body?.pageSize)
      ? req.body.pageSize
      : "a4";

    const result = await imagesToPdfBuffer(images, { pageSize });
    const outName = sanitizeFilename(req.body?.outputName || "images-converted.pdf");
    const finalName = outName.endsWith(".pdf") ? outName : `${outName}.pdf`;

    if (String(req.body?.saveToWorkspace) === "true" || req.body?.saveToWorkspace === true) {
      const saved = await saveBufferToWorkspace(
        result.pdfBuffer,
        finalName,
        result.pageCount,
        req.user._id
      );
      return res
        .status(201)
        .json(new ApiResponse(201, saved, "Images converted and saved to workspace"));
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", buildContentDisposition("attachment", finalName));
    res.setHeader("Content-Length", result.pdfBuffer.length);
    return res.status(200).send(result.pdfBuffer);
  } finally {
    await cleanupUploadedFiles(files);
  }
});
