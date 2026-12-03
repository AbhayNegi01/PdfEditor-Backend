import { Router } from "express";
import {
  applyPdfPageOperations,
  deletePdf,
  downloadPdf,
  duplicatePdf,
  exportPdf,
  extractSelectedPages,
  getAllPdfs,
  getPdfById,
  streamPdfFile,
  updatePdf,
  uploadPdf,
} from "../controllers/pdf.controller.js";
import { verifyAuth } from "../middlewares/auth.middleware.js";
import { uploadPdfMiddleware } from "../middlewares/multer.middleware.js";
import {
  validateBody,
  validateObjectId,
  validateQuery,
} from "../middlewares/validate.middleware.js";
import {
  exportPdfSchema,
  extractPagesSchema,
  listPdfsQuerySchema,
  pagePlanSchema,
  updatePdfSchema,
} from "../validators/pdf.validator.js";

const router = Router();

router.use(verifyAuth);

router
  .route("/")
  .get(validateQuery(listPdfsQuerySchema), getAllPdfs)
  .post(uploadPdfMiddleware.single("pdfFile"), uploadPdf);

// Keep legacy download route while supporting RESTful /:pdfId/download
router
  .route("/download/:pdfId")
  .get(validateObjectId("pdfId"), downloadPdf);

router
  .route("/:pdfId")
  .get(validateObjectId("pdfId"), getPdfById)
  .put(validateObjectId("pdfId"), validateBody(updatePdfSchema), updatePdf)
  .patch(validateObjectId("pdfId"), validateBody(updatePdfSchema), updatePdf)
  .delete(validateObjectId("pdfId"), deletePdf);

router.get("/:pdfId/file", validateObjectId("pdfId"), streamPdfFile);
router.get("/:pdfId/download", validateObjectId("pdfId"), downloadPdf);
router.post("/:pdfId/duplicate", validateObjectId("pdfId"), duplicatePdf);
router.post(
  "/:pdfId/pages",
  validateObjectId("pdfId"),
  validateBody(pagePlanSchema),
  applyPdfPageOperations
);
router.post(
  "/:pdfId/pages/extract",
  validateObjectId("pdfId"),
  validateBody(extractPagesSchema),
  extractSelectedPages
);
router.post(
  "/:pdfId/export",
  validateObjectId("pdfId"),
  validateBody(exportPdfSchema),
  exportPdf
);

export default router;
