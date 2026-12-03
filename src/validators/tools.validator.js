import { z } from "zod";

export const mergeWorkspaceSchema = z.object({
  pdfIds: z.array(z.string().min(1)).min(2, "Select at least 2 documents to merge").max(10),
  outputName: z.string().trim().min(1).max(160).optional().default("merged-document.pdf"),
  saveToWorkspace: z.boolean().optional().default(false),
});
