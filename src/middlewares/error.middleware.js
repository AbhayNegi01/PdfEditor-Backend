import multer from "multer";
import { ZodError } from "zod";
import mongoose from "mongoose";
import ApiError from "../utils/ApiError.js";
import { env } from "../config/env.js";

export const notFoundHandler = (req, res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};

export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = err?.statusCode || 500;
  let message = err?.message || "Internal server error";
  let errors = err?.errors || [];

  if (err instanceof ZodError) {
    statusCode = 400;
    message = "Validation failed";
    errors = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  } else if (err instanceof multer.MulterError) {
    statusCode = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    message =
      err.code === "LIMIT_FILE_SIZE"
        ? `File exceeds maximum allowed size (${Math.round(env.maxPdfSizeBytes / (1024 * 1024))} MB)`
        : err.message;
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid identifier for ${err.path}`;
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = "Database validation failed";
    errors = Object.values(err.errors).map((e) => ({
      path: e.path,
      message: e.message,
    }));
  } else if (err?.code === 11000) {
    statusCode = 409;
    const dupField = Object.keys(err.keyValue || {})[0] || "resource";
    message = `Duplicate value for ${dupField}`;
  } else if (!(err instanceof ApiError)) {
    if (statusCode >= 500) {
      console.error("[UnhandledError]", err);
      if (env.isProduction) {
        message = "Internal server error";
      }
    }
  }

  return res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    errors,
    ...(env.isProduction ? {} : { stack: err?.stack }),
  });
};
