import fs from "fs-extra";
import os from "os";
import path from "path";
import crypto from "crypto";
import { Pdf } from "../models/pdf.model.js";
import { Signature } from "../models/signature.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import {
  uploadOnCloudinary,
  deleteFromCloudinary,
  fetchBufferFromCloudinaryUrl,
} from "../utils/cloudinary.js";
import {
  assertValidPdfFile,
  buildContentDisposition,
  decodeUploadFilename,
  removeTempFile,
  sanitizeFilename,
  toSafeAsciiFilename,
} from "../utils/fileValidation.js";
import {
  applyPagePlan,
  exportPdfWithFields,
  extractPdfPages,
  getPdfMetadata,
} from "../utils/pdfService.js";
import { pdfFieldInputSchema } from "../validators/pdf.validator.js";
import { z } from "zod";

async function findOwnedPdfOrThrow(pdfId, userId) {
  const pdf = await Pdf.findOne({ _id: pdfId, owner: userId });
  if (!pdf) {
    throw new ApiError(404, "PDF not found");
  }
  return pdf;
}

async function uploadBufferToCloudinary(buffer, originalFilename, existingPublicId = null) {
  const tempPath = path.join(
    os.tmpdir(),
    "pdfease-uploads",
    `${Date.now()}-${crypto.randomBytes(6).toString("hex")}-${toSafeAsciiFilename(originalFilename)}`
  );
  await fs.ensureDir(path.dirname(tempPath));
  await fs.writeFile(tempPath, buffer);
  const uploaded = await uploadOnCloudinary(tempPath, existingPublicId);
  if (!uploaded) {
    throw new ApiError(502, "Failed to upload PDF to cloud storage");
  }
  return uploaded;
}

const uploadPdf = asyncHandler(async (req, res) => {
  if (!req.file?.path) {
    throw new ApiError(400, "PDF file is required");
  }

  const localPath = req.file.path;
  try {
    await assertValidPdfFile(localPath);
    const pdfBuffer = await fs.readFile(localPath);
    let metadata;
    try {
      metadata = await getPdfMetadata(pdfBuffer);
    } catch {
      throw new ApiError(400, "Corrupted or unreadable PDF document");
    }

    let incomingFields = [];
    if (req.body?.fields) {
      let parsedJson;
      try {
        parsedJson =
          typeof req.body.fields === "string"
            ? JSON.parse(req.body.fields)
            : req.body.fields;
      } catch {
        throw new ApiError(400, "Invalid JSON in fields payload");
      }
      incomingFields = z.array(pdfFieldInputSchema).parse(parsedJson);
    }

    const decodedOriginalName = decodeUploadFilename(
      req.file.originalname || "document.pdf"
    );
    const displayName = sanitizeFilename(
      req.body?.name || decodedOriginalName
    );

    const uploaded = await uploadOnCloudinary(localPath);
    if (!uploaded) {
      throw new ApiError(502, "Failed to upload PDF to cloud storage");
    }

    const pdf = await Pdf.create({
      owner: req.user._id,
      name: displayName.endsWith(".pdf") ? displayName : `${displayName}.pdf`,
      status: "draft",
      pageCount: metadata.pageCount,
      fileSize: pdfBuffer.length,
      coordinateSpace: "pdfPoints",
      pdfUrl: uploaded.url,
      publicId: uploaded.publicId,
      fields: incomingFields,
      lastOpenedAt: new Date(),
    });

    return res
      .status(201)
      .json(new ApiResponse(201, pdf, "PDF uploaded successfully"));
  } finally {
    await removeTempFile(localPath);
  }
});

const getAllPdfs = asyncHandler(async (req, res) => {
  const {
    search = "",
    status = "all",
    sortBy = "updatedAt",
    order = "desc",
    page = 1,
    limit = 50,
  } = req.query;

  const filter = { owner: req.user._id };
  if (status === "completed") {
    filter.status = "completed";
  } else if (status === "draft") {
    filter.status = { $in: ["draft", "in_progress"] };
  }
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.name = { $regex: escaped, $options: "i" };
  }

  const sortOrder = order === "asc" ? 1 : -1;
  const skip = (Number(page) - 1) * Number(limit);

  const [pdfs, total, statusCountsRaw] = await Promise.all([
    Pdf.find(filter)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(Number(limit))
      .select("-fields.imageData"),
    Pdf.countDocuments(filter),
    Pdf.aggregate([
      { $match: { owner: req.user._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);

  const counts = { all: 0, draft: 0, completed: 0 };
  for (const row of statusCountsRaw) {
    if (row._id === "completed") {
      counts.completed += row.count;
    } else {
      counts.draft += row.count;
    }
    counts.all += row.count;
  }

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        items: pdfs,
        pagination: {
          page: Number(page),
          limit: Number(limit),
          total,
          totalPages: Math.max(1, Math.ceil(total / Number(limit))),
        },
        counts,
      },
      "PDFs fetched successfully"
    )
  );
});

const getPdfById = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);
  pdf.lastOpenedAt = new Date();
  await pdf.save({ timestamps: false });

  return res
    .status(200)
    .json(new ApiResponse(200, pdf, "PDF fetched successfully"));
});

const streamPdfFile = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);

  const buffer = await fetchBufferFromCloudinaryUrl(pdf.pdfUrl);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", buildContentDisposition("inline", pdf.name));
  res.setHeader("Content-Length", buffer.length);
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  return res.status(200).send(buffer);
});

const updatePdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const { fields, name, status, coordinateSpace } = req.body;

  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);

  if (name !== undefined) {
    const safeName = sanitizeFilename(name);
    pdf.name = safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf`;
  }

  if (coordinateSpace !== undefined) {
    pdf.coordinateSpace = coordinateSpace;
  }

  if (Array.isArray(fields)) {
    pdf.fields = fields;
    pdf.markModified("fields");
  }

  if (status !== undefined) {
    pdf.status = status;
  }

  await pdf.save();

  return res
    .status(200)
    .json(new ApiResponse(200, pdf, "PDF updated successfully"));
});

const duplicatePdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const source = await findOwnedPdfOrThrow(pdfId, req.user._id);

  const buffer = await fetchBufferFromCloudinaryUrl(source.pdfUrl);
  const copyName = sanitizeFilename(`Copy of ${source.name}`);
  const uploaded = await uploadBufferToCloudinary(buffer, copyName);

  const clonedFields = (source.fields || []).map((f) => {
    const obj = typeof f.toObject === "function" ? f.toObject() : { ...f };
    delete obj._id;
    return obj;
  });

  const duplicate = await Pdf.create({
    owner: req.user._id,
    name: copyName,
    status: "draft",
    pageCount: source.pageCount,
    fileSize: buffer.length,
    coordinateSpace: source.coordinateSpace || "pdfPoints",
    pdfUrl: uploaded.url,
    publicId: uploaded.publicId,
    fields: clonedFields,
  });

  return res
    .status(201)
    .json(new ApiResponse(201, duplicate, "PDF duplicated successfully"));
});

const applyPdfPageOperations = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const { pagePlan } = req.body;

  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);
  const sourceBuffer = await fetchBufferFromCloudinaryUrl(pdf.pdfUrl);

  let result;
  try {
    result = await applyPagePlan(sourceBuffer, pagePlan, pdf.fields || []);
  } catch (err) {
    throw new ApiError(400, err.message || "Invalid page operation");
  }

  // Upload under a fresh publicId so Cloudinary CDN never serves stale cached bytes
  const oldPublicId = pdf.publicId;
  const uploaded = await uploadBufferToCloudinary(result.pdfBuffer, pdf.name);
  if (oldPublicId && oldPublicId !== uploaded.publicId) {
    await deleteFromCloudinary(oldPublicId).catch(() => {});
  }

  pdf.pdfUrl = uploaded.url;
  pdf.publicId = uploaded.publicId;
  pdf.pageCount = result.pageCount;
  pdf.fileSize = result.pdfBuffer.length;
  pdf.fields = result.fields;
  pdf.markModified("fields");
  await pdf.save();

  return res
    .status(200)
    .json(new ApiResponse(200, pdf, "Page changes applied successfully"));
});

const extractSelectedPages = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const { pages, saveToWorkspace, name } = req.body;

  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);
  const sourceBuffer = await fetchBufferFromCloudinaryUrl(pdf.pdfUrl);

  let extractedBuffer;
  try {
    extractedBuffer = await extractPdfPages(sourceBuffer, pages);
  } catch (err) {
    throw new ApiError(400, err.message || "Failed to extract pages");
  }

  const baseName = pdf.name.replace(/\.pdf$/i, "");
  const outName = sanitizeFilename(
    name || `${baseName}-pages-${pages.join("-")}.pdf`
  );
  const finalName = outName.endsWith(".pdf") ? outName : `${outName}.pdf`;

  if (saveToWorkspace) {
    const uploaded = await uploadBufferToCloudinary(extractedBuffer, finalName);
    const created = await Pdf.create({
      owner: req.user._id,
      name: finalName,
      status: "draft",
      pageCount: pages.length,
      fileSize: extractedBuffer.length,
      coordinateSpace: "pdfPoints",
      pdfUrl: uploaded.url,
      publicId: uploaded.publicId,
      fields: [],
    });
    return res
      .status(201)
      .json(new ApiResponse(201, created, "Extracted pages saved as new document"));
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", buildContentDisposition("attachment", finalName));
  res.setHeader("Content-Length", extractedBuffer.length);
  return res.status(200).send(extractedBuffer);
});

const exportPdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);

  const fieldsToRender = req.body?.fields ?? pdf.fields ?? [];
  const coordinateSpace = req.body?.coordinateSpace ?? pdf.coordinateSpace ?? "pdfPoints";

  const sourceBuffer = await fetchBufferFromCloudinaryUrl(pdf.pdfUrl);

  // Resolve any signatureId references owned by this user
  const signatureIds = fieldsToRender
    .map((f) => f.signatureId)
    .filter((id) => Boolean(id));
  const signatureLookup = new Map();
  if (signatureIds.length > 0) {
    const sigDocs = await Signature.find({
      _id: { $in: signatureIds },
      owner: req.user._id,
    });
    for (const sig of sigDocs) {
      signatureLookup.set(sig._id.toString(), sig.imageData);
    }
  }

  const exportedBuffer = await exportPdfWithFields(sourceBuffer, fieldsToRender, {
    coordinateSpace,
    signatureLookup,
  });

  if (req.body?.markCompleted) {
    pdf.status = "completed";
    await pdf.save();
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", buildContentDisposition("attachment", pdf.name));
  res.setHeader("Content-Length", exportedBuffer.length);
  return res.status(200).send(exportedBuffer);
});

const downloadPdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);
  const sourceBuffer = await fetchBufferFromCloudinaryUrl(pdf.pdfUrl);

  const flattened = req.query.flattened === "true";
  const outputBuffer =
    flattened && pdf.fields?.length > 0
      ? await exportPdfWithFields(sourceBuffer, pdf.fields, {
          coordinateSpace: pdf.coordinateSpace || "pdfPoints",
        })
      : sourceBuffer;

  res.setHeader("Content-Disposition", buildContentDisposition("attachment", pdf.name));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Length", outputBuffer.length);
  return res.status(200).send(outputBuffer);
});

const deletePdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const pdf = await findOwnedPdfOrThrow(pdfId, req.user._id);

  await deleteFromCloudinary(pdf.publicId);
  await Pdf.deleteOne({ _id: pdf._id, owner: req.user._id });

  return res
    .status(200)
    .json(new ApiResponse(200, null, "PDF deleted successfully"));
});

export {
  uploadPdf,
  getAllPdfs,
  getPdfById,
  streamPdfFile,
  updatePdf,
  duplicatePdf,
  applyPdfPageOperations,
  extractSelectedPages,
  exportPdf,
  downloadPdf,
  deletePdf,
};
