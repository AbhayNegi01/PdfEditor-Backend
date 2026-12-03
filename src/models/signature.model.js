import mongoose, { Schema } from "mongoose";

const signatureSchema = new Schema(
  {
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      default: "My Signature",
    },
    imageData: {
      type: String,
      required: true,
    },
    mimeType: {
      type: String,
      enum: ["image/png", "image/jpeg", "image/webp"],
      default: "image/png",
    },
    width: {
      type: Number,
      default: 240,
    },
    height: {
      type: Number,
      default: 90,
    },
  },
  { timestamps: true }
);

signatureSchema.index({ owner: 1, createdAt: -1 });

export const Signature = mongoose.model("Signature", signatureSchema);
