import { z } from "zod";

const fieldStyleSchema = z
  .object({
    fontSize: z.number().min(6).max(72).optional(),
    fontFamily: z.enum(["Helvetica", "TimesRoman", "Courier"]).optional(),
    textColor: z.string().max(32).optional(),
    backgroundColor: z.string().max(32).optional(),
    borderColor: z.string().max(32).optional(),
    borderWidth: z.number().min(0).max(10).optional(),
    borderRadius: z.number().min(0).max(32).optional(),
    textAlign: z.enum(["left", "center", "right"]).optional(),
    opacity: z.number().min(0.1).max(1).optional(),
  })
  .optional();

export const pdfFieldInputSchema = z
  .object({
    _id: z.string().optional(),
    clientId: z.string().optional(),
    fieldType: z.enum([
      "text",
      "radio",
      "checkbox",
      "dropdown",
      "date",
      "signature",
      "image",
    ]),
    position: z.object({
      x: z.number().finite(),
      y: z.number().finite(),
    }),
    width: z.number().min(10).max(5000).default(150),
    height: z.number().min(10).max(5000).default(32),
    rotation: z.number().min(-360).max(360).optional().default(0),
    pageNumber: z.number().int().min(1),
    label: z.string().max(500).optional().default(""),
    placeholder: z.string().max(300).optional().default(""),
    defaultValue: z.any().optional(),
    value: z.any().optional(),
    required: z.boolean().optional().default(false),
    groupName: z.string().max(100).optional().default(""),
    signatureId: z.string().max(100).optional().default(""),
    imageData: z.string().max(2_000_000).optional().default(""),
    style: fieldStyleSchema,
    options: z.array(z.string().max(200)).optional().default([]),
  })
  .superRefine((val, ctx) => {
    if (val.fieldType === "dropdown" && (!val.options || val.options.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "Dropdown fields require at least one option",
      });
    }
  });

export const updatePdfSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  status: z.enum(["draft", "completed"]).optional(),
  coordinateSpace: z.enum(["legacy800", "pdfPoints"]).optional(),
  fields: z.array(pdfFieldInputSchema).optional(),
});

export const listPdfsQuerySchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
  status: z.enum(["all", "draft", "completed"]).optional().default("all"),
  sortBy: z.enum(["updatedAt", "createdAt", "name"]).optional().default("updatedAt"),
  order: z.enum(["asc", "desc"]).optional().default("desc"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export const pagePlanSchema = z.object({
  pagePlan: z
    .array(
      z.object({
        sourcePage: z.number().int().min(1),
        rotateDelta: z.number().int().optional().default(0),
      })
    )
    .min(1, "At least one page is required"),
});

export const extractPagesSchema = z.object({
  pages: z.array(z.number().int().min(1)).min(1, "Select at least one page"),
  saveToWorkspace: z.boolean().optional().default(false),
  name: z.string().trim().min(1).max(160).optional(),
});

export const exportPdfSchema = z.object({
  fields: z.array(pdfFieldInputSchema).optional(),
  coordinateSpace: z.enum(["legacy800", "pdfPoints"]).optional(),
  markCompleted: z.boolean().optional().default(false),
});
