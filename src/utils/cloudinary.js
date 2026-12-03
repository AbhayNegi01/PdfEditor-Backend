import { v2 as cloudinary } from "cloudinary";
import { env } from "../config/env.js";
import { removeTempFile } from "./fileValidation.js";

cloudinary.config({
  cloud_name: env.cloudinary.cloudName,
  api_key: env.cloudinary.apiKey,
  api_secret: env.cloudinary.apiSecret,
});

const uploadOnCloudinary = async (localFilePath, publicId = null) => {
  try {
    if (!localFilePath) return null;
    const response = await cloudinary.uploader.upload(localFilePath, {
      resource_type: "raw",
      use_filename: !publicId,
      unique_filename: !publicId,
      overwrite: Boolean(publicId),
      invalidate: Boolean(publicId),
      public_id: publicId || undefined,
    });
    return {
      url: response.secure_url,
      publicId: response.public_id,
      bytes: response.bytes,
    };
  } catch (error) {
    console.error("Cloudinary Upload Error:", error?.message || error);
    return null;
  } finally {
    await removeTempFile(localFilePath);
  }
};

const deleteFromCloudinary = async (publicId) => {
  if (!publicId) return false;
  try {
    const { result } = await cloudinary.uploader.destroy(publicId, {
      resource_type: "raw",
      invalidate: true,
    });
    return result === "ok" || result === "not found";
  } catch (error) {
    console.error(`Cloudinary delete error: ${error.message}`);
    return false;
  }
};

const fetchBufferFromCloudinaryUrl = async (url) => {
  if (!url) throw new Error("Missing PDF URL");
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch PDF from storage (status ${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
};

export {
  cloudinary,
  uploadOnCloudinary,
  deleteFromCloudinary,
  fetchBufferFromCloudinaryUrl,
};
