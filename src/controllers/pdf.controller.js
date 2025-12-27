import mongoose from "mongoose";
import https from "https";
import fs from "fs-extra";
import { PDFDocument } from "pdf-lib";
import { Pdf } from "../models/pdf.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { uploadOnCloudinary, deleteFromCloudinary, cloudinary } from "../utils/cloudinary.js";

const getPageCount = async (filePath) => {
  try {
    const pdfBuffer = await fs.readFile(filePath);
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    return pdfDoc.getPageCount();
  } catch (error) {
    throw new ApiError(500, "Failed to read PDF page count");
  }
};

const uploadPdf = asyncHandler (async (req, res) => {
  // console.log("📂 Files received:", req.files);
  // console.log("📂 File received:", req.file);
  // console.log("📝 Body:", req.body);

  if(!req.file) {
    throw new ApiError(400, "No file uploaded")
  }
  const pdfFileLocalPath = req.file?.path

  if(!pdfFileLocalPath) {
    throw new ApiError(400, "Pdf file is required")
  }

  // console.log("Uploading file:", pdfFileLocalPath);
  // const existingPDF = await Pdf.findOne({ name: req.file.filename });

  // if (existingPDF) {
  //   throw new ApiError(400, "PDF already exists with this name");
  // }

  const pageCount = await getPageCount(pdfFileLocalPath);

  const pdfFile = await uploadOnCloudinary(pdfFileLocalPath)

  if(!pdfFile) {
    throw new ApiError(400, "Failed to upload Pdf to cloudinary")
  }

  // If fields were sent in the upload request, try to parse them and store
  let incomingFields = [];
  if (req.body && req.body.fields) {
    try {
      const parsed = typeof req.body.fields === 'string' ? JSON.parse(req.body.fields) : req.body.fields;
      if (Array.isArray(parsed)) incomingFields = parsed;
    } catch (err) {
      // ignore parse errors and store empty fields
      incomingFields = [];
    }
  }

  const pdf = await Pdf.create({
    name: req.file.filename,
    pdfUrl: pdfFile.url,
    pageCount,
    publicId: pdfFile.publicId,
    fields: incomingFields
  })

  if(!pdf) {
    throw new ApiError(500, "Something went wrong while uploading the pdf")
  }

  return res
  .status(200)
  .json(new ApiResponse(200, pdf, "Pdf uploaded successfully"))
});

const getAllPdfs = asyncHandler (async (req, res) => {
  const pdfs = await Pdf.find();
  if (!pdfs || pdfs.length === 0) {
    throw new ApiError(404, "No PDFs found");
  }
  return res
  .status(200)
  .json(new ApiResponse(200, pdfs, "PDFs fetched successfully"));
});

const getPdfById = asyncHandler (async (req, res) => {
  const { pdfId } = req.params;

  const pdf = await Pdf.findById(pdfId);
  if (!pdf) {
    throw new ApiError(404, "PDF not found");
  }

  return res
  .status(200)
  .json(new ApiResponse(200, pdf, "PDF fetched successfully"));
});

const updatePdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const { fields } = req.body;

  // Validate incoming fields
  if (!Array.isArray(fields)) {
    throw new ApiError(400, "Fields data is required and should be an array");
  }

  // Find PDF by ID
  const pdf = await Pdf.findById(pdfId);
  if (!pdf) {
    throw new ApiError(404, "PDF not found");
  }

  // Replace entire fields array
  pdf.fields = fields;

  // Mark modified so Mongoose detects the update to nested array
  pdf.markModified("fields");

  // Save changes
  await pdf.save();

  // Optionally return updated pdf, or just the updated fields
  return res
    .status(200)
    .json(new ApiResponse(200, pdf, "PDF updated successfully"));
});


const downloadPdf = asyncHandler (async (req, res) => {
  const { pdfId } = req.params;

  // Find the PDF in MongoDB
  const pdf = await Pdf.findById(pdfId);
  if (!pdf) {
    throw new ApiError(404, "PDF not found");
  }

  const cloudinaryUrl = pdf.pdfUrl;
  // console.log("Cloudinary URL:", cloudinaryUrl);

  if (!cloudinaryUrl) {
    throw new ApiError(500, "Failed to generate download URL");
  }

  // Fetch the file from Cloudinary using https
  https.get(cloudinaryUrl, (fileResponse) => {
    if (fileResponse.statusCode !== 200) {
      throw new ApiError(500, "Failed to fetch file");
    }

    // set headers for direct download
    res.setHeader("Content-Disposition", `attachment; filename="${pdf.name}"`);
    res.setHeader("Content-Type", "application/pdf");

    // pipe the file stream directly to the response
    fileResponse.pipe(res);
  })
  .on("error", (err) => {
    console.error("Download error:", err);
    throw new ApiError(500, "Download failed");
  });
});

const deletePdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;

  const pdf = await Pdf.findById(pdfId);
  if (!pdf) throw new ApiError(404, "PDF not found");

  await deleteFromCloudinary(pdf.publicId);   //Remove from Cloudinary

  await Pdf.findByIdAndDelete(pdfId);   // Remove from MongoDB

  return res
  .status(200)
  .json(new ApiResponse(200, null, "PDF deleted successfully"));
});

export {
  uploadPdf,
  getAllPdfs,
  getPdfById,
  updatePdf,
  downloadPdf,
  deletePdf,
}