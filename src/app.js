import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { apiLimiter } from "./middlewares/rateLimit.middleware.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";

import authRouter from "./routes/auth.route.js";
import pdfRouter from "./routes/pdf.route.js";
import signatureRouter from "./routes/signature.route.js";
import toolsRouter from "./routes/tools.route.js";

const app = express();

app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow non-browser / same-origin requests without Origin header
      if (!origin) return callback(null, true);
      if (env.corsOrigins.includes(origin)) {
        return callback(null, true);
      }
      if (
        !env.isProduction &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      ) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
  })
);

app.use(cookieParser());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Lightweight request logging (excluding noisy health checks)
app.use((req, res, next) => {
  if (req.path === "/api/v1/health") return next();
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (env.nodeEnv !== "test") {
      console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${duration}ms`);
    }
  });
  next();
});

app.get("/api/v1/health", (req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/v1", apiLimiter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/pdfs", pdfRouter);
app.use("/api/v1/signatures", signatureRouter);
app.use("/api/v1/tools", toolsRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
