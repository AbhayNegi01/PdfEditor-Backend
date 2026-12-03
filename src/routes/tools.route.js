import { Router } from "express";
import {
  compressPdf,
  imagesToPdf,
  mergePdfs,
  splitPdf,
} from "../controllers/tools.controller.js";
import { verifyAuth } from "../middlewares/auth.middleware.js";
import {
  uploadImageMiddleware,
  uploadPdfMiddleware,
} from "../middlewares/multer.middleware.js";

const router = Router();

router.use(verifyAuth);

router.post("/merge", uploadPdfMiddleware.array("files", 10), mergePdfs);
router.post("/split", uploadPdfMiddleware.single("file"), splitPdf);
router.post("/compress", uploadPdfMiddleware.single("file"), compressPdf);
router.post(
  "/images-to-pdf",
  uploadImageMiddleware.array("images", 20),
  imagesToPdf
);

export default router;
