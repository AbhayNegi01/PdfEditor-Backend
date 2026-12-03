import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, "../..");

dotenv.config({ path: path.join(backendRoot, ".env") });

const isProduction = process.env.NODE_ENV === "production";

function getRequiredSecret(name, devFallback) {
  const value = process.env[name];
  if (value && value.trim().length >= 16) {
    return value.trim();
  }
  if (isProduction) {
    throw new Error(`Missing or weak required environment variable: ${name}`);
  }
  console.warn(`[env] ${name} not set; using ephemeral development fallback.`);
  return devFallback;
}

const rawOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((o) => o.trim())
  .filter((o) => o && o !== "*");

export const env = {
  backendRoot,
  nodeEnv: process.env.NODE_ENV || "development",
  isProduction,
  port: Number(process.env.PORT) || 8000,
  mongodbUri: process.env.MONGODB_URI || "",
  corsOrigins: rawOrigins.length > 0 ? rawOrigins : ["http://localhost:5173"],
  clientUrl: process.env.CLIENT_URL || rawOrigins[0] || "http://localhost:5173",
  jwtAccessSecret: getRequiredSecret(
    "JWT_ACCESS_SECRET",
    "dev-pdfease-access-secret-change-in-prod"
  ),
  jwtRefreshSecret: getRequiredSecret(
    "JWT_REFRESH_SECRET",
    "dev-pdfease-refresh-secret-change-in-prod"
  ),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "1d",
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "7d",
  maxPdfSizeBytes: (Number(process.env.MAX_PDF_SIZE_MB) || 25) * 1024 * 1024,
  maxImageSizeBytes: (Number(process.env.MAX_IMAGE_SIZE_MB) || 5) * 1024 * 1024,
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
    apiKey: process.env.CLOUDINARY_API_KEY || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || "",
  },
};
