import {v2 as cloudinary} from "cloudinary";
import fs from "fs-extra";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME, 
  api_key: process.env.CLOUDINARY_API_KEY, 
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const uploadOnCloudinary = async(localFilePath, publicId = null) => {
  try {
      if(!localFilePath) return null
      //upload the file on cloudinary
      const response = await cloudinary.uploader.upload(localFilePath, {
          resource_type: "raw",
          use_filename: true,
          unique_filename: !publicId, // Only generate a new filename for new uploads
          public_id: publicId || undefined // Keep previous ID if updating
      })
      fs.unlinkSync(localFilePath)
      // return response;
      return {
        url: response.secure_url,
        publicId: response.public_id
      };
    } catch (error) {
      console.error("Cloudinary Upload Error:", error);
      fs.unlinkSync(localFilePath) //remove the locally saved temporary file as the upload operation got failed
      return null;
    }
}

const deleteFromCloudinary = async (publicId) => {
  try {
    const { result } = await cloudinary.uploader.destroy(publicId, {
      resource_type: "raw" 
    });
    console.log(result === "ok" ? `✅ Deleted: ${publicId}` : `⚠️ Delete failed: ${publicId}`);
    return result === "ok";
  } catch (error) {
    console.error(`❌ Cloudinary delete error: ${error.message}`);
    return false;
  }
};

export {
  cloudinary,
  uploadOnCloudinary,
  deleteFromCloudinary
}