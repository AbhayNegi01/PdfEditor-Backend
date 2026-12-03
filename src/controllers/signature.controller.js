import { Signature } from "../models/signature.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import asyncHandler from "../utils/asyncHandler.js";
import { detectImageType } from "../utils/fileValidation.js";

export const getSignatures = asyncHandler(async (req, res) => {
  const signatures = await Signature.find({ owner: req.user._id }).sort({
    createdAt: -1,
  });

  return res
    .status(200)
    .json(new ApiResponse(200, signatures, "Signatures fetched successfully"));
});

export const createSignature = asyncHandler(async (req, res) => {
  const { name, imageData, width, height } = req.body;

  const match = imageData.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
  if (!match) {
    throw new ApiError(400, "Invalid signature image format");
  }

  const buffer = Buffer.from(match[2], "base64");
  const detected = detectImageType(buffer);
  if (!detected) {
    throw new ApiError(400, "Invalid signature image bytes");
  }

  const mimeMap = {
    png: "image/png",
    jpg: "image/jpeg",
    webp: "image/webp",
  };

  const count = await Signature.countDocuments({ owner: req.user._id });
  if (count >= 25) {
    throw new ApiError(400, "Maximum of 25 saved signatures reached");
  }

  const signature = await Signature.create({
    owner: req.user._id,
    name,
    imageData,
    mimeType: mimeMap[detected],
    width,
    height,
  });

  return res
    .status(201)
    .json(new ApiResponse(201, signature, "Signature saved successfully"));
});

export const deleteSignature = asyncHandler(async (req, res) => {
  const { signatureId } = req.params;
  const deleted = await Signature.findOneAndDelete({
    _id: signatureId,
    owner: req.user._id,
  });

  if (!deleted) {
    throw new ApiError(404, "Signature not found");
  }

  return res
    .status(200)
    .json(new ApiResponse(200, null, "Signature deleted successfully"));
});
