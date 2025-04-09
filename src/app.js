import express from "express";
import cors from "cors";

const app = express();

app.use(cors({
  origin: process.env.CORS_ORIGIN,
  credentials: true
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));

import pdfRouter from "./routes/pdf.route.js";

app.use("/api/v1/pdfs", pdfRouter);

export default app;