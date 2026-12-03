import { z } from "zod";

export const createSignatureSchema = z.object({
  name: z.string().trim().min(1).max(80).optional().default("My Signature"),
  imageData: z
    .string()
    .min(20, "Signature image data is required")
    .max(1_500_000, "Signature image is too large")
    .refine(
      (val) => /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(val),
      "Signature must be a base64 PNG, JPEG, or WebP image"
    ),
  width: z.number().min(20).max(2000).optional().default(240),
  height: z.number().min(20).max(2000).optional().default(90),
});
