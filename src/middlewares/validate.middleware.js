import mongoose from "mongoose";
import ApiError from "../utils/ApiError.js";

export const validateBody = (schema) => (req, res, next) => {
  const parsed = schema.parse(req.body);
  req.body = parsed;
  next();
};

export const validateQuery = (schema) => (req, res, next) => {
  const parsed = schema.parse(req.query);
  req.query = parsed;
  next();
};

export const validateObjectId = (paramName = "pdfId") => (req, res, next) => {
  const value = req.params?.[paramName];
  if (!value || !mongoose.Types.ObjectId.isValid(value)) {
    return next(new ApiError(400, `Invalid ${paramName}`));
  }
  next();
};
