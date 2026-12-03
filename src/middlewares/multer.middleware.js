import multer from "multer";
import os from "os";
import path from "path";
import crypto from "crypto";
import fs from "fs-extra";
import ApiError from "../utils/ApiError.js";
import { env } from "../config/env.js";
import { toSafeAsciiFilename } from "../utils/fileValidation.js";

const TEMP_DIR = path.join(os.tmpdir(), "pdfease-uploads");
fs.ensureDirSync(TEMP_DIR);

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    fs.ensureDir(TEMP_DIR)
      .then(() => cb(null, TEMP_DIR))
      .catch((err) => cb(err));
  },
  filename: function (req, file, cb) {
    const safeName = toSafeAsciiFilename(file.originalname, ".bin");
    const uniquePrefix = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
    cb(null, `${uniquePrefix}-${safeName}`);
  },
});

const pdfFileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || "").toLowerCase();
  const allowedMimes = ["application/pdf", "application/x-pdf", "application/octet-stream"];
  if (ext !== ".pdf" && !allowedMimes.includes(file.mimetype)) {
    return cb(new ApiError(400, "Only PDF files (.pdf) are allowed"));
  }
  cb(null, true);
};

const imageFileFilter = (req, file, cb) => {
  const allowedMimes = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
  if (!allowedMimes.includes(file.mimetype)) {
    return cb(new ApiError(400, "Only PNG, JPEG, and WebP images are allowed"));
  }
  cb(null, true);
};

export const uploadPdfMiddleware = multer({
  storage,
  fileFilter: pdfFileFilter,
  limits: {
    fileSize: env.maxPdfSizeBytes,
    files: 10,
  },
});

export const uploadImageMiddleware = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: env.maxImageSizeBytes,
    files: 20,
  },
});

// Backwards-compatible alias
export const upload = uploadPdfMiddleware;
