import { Router } from 'express';
import {
  deletePdf,
  downloadPdf,
  getAllPdfs,
  getPdfById,
  updatePdf,
  uploadPdf,
} from "../controllers/pdf.controller.js";
import { upload } from "../middlewares/multer.middleware.js";

const router = Router();

router
  .route("/")
  .get(getAllPdfs)
  .post(upload.single("pdfFile"), uploadPdf);

router
  .route("/:pdfId")
  .get(getPdfById)
  .put(updatePdf)
  .delete(deletePdf)

router
  .route("/download/:pdfId")
  .get(downloadPdf);

export default router;