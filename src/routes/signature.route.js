import { Router } from "express";
import {
  createSignature,
  deleteSignature,
  getSignatures,
} from "../controllers/signature.controller.js";
import { verifyAuth } from "../middlewares/auth.middleware.js";
import {
  validateBody,
  validateObjectId,
} from "../middlewares/validate.middleware.js";
import { createSignatureSchema } from "../validators/signature.validator.js";

const router = Router();

router.use(verifyAuth);

router
  .route("/")
  .get(getSignatures)
  .post(validateBody(createSignatureSchema), createSignature);

router
  .route("/:signatureId")
  .delete(validateObjectId("signatureId"), deleteSignature);

export default router;
