import mongoose, { Schema } from "mongoose";

const fieldStyleSchema = new Schema(
  {
    fontSize: { type: Number, default: 12, min: 6, max: 72 },
    fontFamily: {
      type: String,
      enum: ["Helvetica", "TimesRoman", "Courier"],
      default: "Helvetica",
    },
    textColor: { type: String, default: "#111827" },
    backgroundColor: { type: String, default: "#ffffff" },
    borderColor: { type: String, default: "#cbd5e1" },
    borderWidth: { type: Number, default: 1, min: 0, max: 10 },
    borderRadius: { type: Number, default: 4, min: 0, max: 32 },
    textAlign: { type: String, enum: ["left", "center", "right"], default: "left" },
    opacity: { type: Number, default: 1, min: 0.1, max: 1 },
  },
  { _id: false }
);

const pdfFieldSchema = new Schema({
  clientId: { type: String, default: undefined },
  fieldType: {
    type: String,
    enum: ["text", "radio", "checkbox", "dropdown", "date", "signature", "image"],
    required: true,
  },
  position: {
    x: { type: Number, required: true, default: 0 },
    y: { type: Number, required: true, default: 0 },
  },
  width: {
    type: Number,
    default: 150,
    min: 10,
  },
  height: {
    type: Number,
    default: 32,
    min: 10,
  },
  rotation: {
    type: Number,
    default: 0,
    min: -360,
    max: 360,
  },
  pageNumber: {
    type: Number,
    required: true,
    min: 1,
  },
  label: {
    type: String,
    default: "",
  },
  placeholder: {
    type: String,
    default: "",
  },
  defaultValue: {
    type: Schema.Types.Mixed,
    default: "",
  },
  value: {
    type: Schema.Types.Mixed,
    default: "",
  },
  required: {
    type: Boolean,
    default: false,
  },
  groupName: {
    type: String,
    default: "",
  },
  signatureId: {
    type: String,
    default: "",
  },
  imageData: {
    type: String,
    default: "",
  },
  style: {
    type: fieldStyleSchema,
    default: () => ({}),
  },
  options: {
    type: [String],
    default: [],
    validate: {
      validator: function (v) {
        if (this.fieldType === "dropdown") return Array.isArray(v) && v.length > 0;
        return true;
      },
      message: "Options are required for dropdown fields.",
    },
  },
});

const pdfSchema = new Schema(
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
      maxlength: 160,
    },
    status: {
      type: String,
      enum: ["draft", "completed"],
      default: "draft",
      index: true,
    },
    pageCount: {
      type: Number,
      required: true,
      min: 1,
    },
    fileSize: {
      type: Number,
      default: 0,
      min: 0,
    },
    coordinateSpace: {
      type: String,
      enum: ["legacy800", "pdfPoints"],
      default: "pdfPoints",
    },
    pdfUrl: {
      type: String,
      required: true,
    },
    publicId: {
      type: String,
      required: true,
      unique: true,
    },
    lastOpenedAt: {
      type: Date,
      default: Date.now,
    },
    fields: {
      type: [pdfFieldSchema],
      default: [],
    },
  },
  { timestamps: true }
);

pdfSchema.index({ owner: 1, updatedAt: -1 });
pdfSchema.index({ owner: 1, createdAt: -1 });
pdfSchema.index({ owner: 1, status: 1, updatedAt: -1 });

export const Pdf = mongoose.model("Pdf", pdfSchema);
