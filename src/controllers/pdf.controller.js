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

  const pdf = await Pdf.create({
    name: req.file.filename,
    pdfUrl: pdfFile.url,
    pageCount,
    publicId: pdfFile.publicId,
    fields: []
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

const updatePdf = asyncHandler (async (req, res) => {
  const { pdfId } = req.params;
  const { fields } = req.body;

  const pdf = await Pdf.findById(pdfId);
  if (!pdf) {
    throw new ApiError(404, "PDF not found");
  }

  // Validate fields
  if (!Array.isArray(fields) || fields.length === 0) {
    throw new ApiError(400, "Fields data is required and should be an array");
  }

  // // Update fields dynamically
  // fields.forEach((newField) => {
  //   if (newField._id) {
  //     // Updating an existing field
  //     const existingField = pdf.fields.find(
  //       (field) => field._id.toString() === newField._id
  //     );

  //     if (existingField) {
  //       existingField.position = newField.position ?? existingField.position;
  //       existingField.width = newField.width ?? existingField.width;
  //       existingField.height = newField.height ?? existingField.height;
  //       existingField.label = newField.label ?? existingField.label;
  //       existingField.value = newField.value ?? existingField.value; // Allow empty values
  //       existingField.options = newField.options ?? existingField.options;
  //     }
  //   } else {
  //     // Adding a new field
  //     pdf.fields.push(newField);
  //   }
  // });

  // Map over existing fields and update them
  pdf.fields = pdf.fields.map((field) => {
    const updatedField = fields.find((newField) => newField._id === field._id.toString());

    return updatedField
      ? {
          ...field.toObject(), // Convert Mongoose object to plain object
          position: updatedField.position ?? field.position,
          width: updatedField.width ?? field.width,
          height: updatedField.height ?? field.height,
          label: updatedField.label ?? field.label,
          value: updatedField.value ?? field.value,
          options: updatedField.options ?? field.options,
        }
      : field;
  });

  // Add new fields (if they don't have an _id)
  const newFields = fields.filter((newField) => !newField._id);
  pdf.fields.push(...newFields);

  await pdf.save();

  return res
  .status(200)
  .json(new ApiResponse(200, pdf, "Pdf updated successfully"))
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