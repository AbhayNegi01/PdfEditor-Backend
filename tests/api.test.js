import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { PDFDocument } from "pdf-lib";

// In-memory stores for User, Pdf, and Signature models so tests run offline without MongoDB
const users = new Map();
const pdfs = new Map();
const signatures = new Map();

vi.mock("../src/utils/cloudinary.js", () => ({
  cloudinary: {},
  uploadOnCloudinary: vi.fn(async (localPath) => {
    const fs = await import("fs-extra");
    await fs.default.remove(localPath).catch(() => {});
    const id = `mock-pub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return {
      url: `https://res.cloudinary.com/demo/raw/upload/${id}.pdf`,
      publicId: id,
      bytes: 1024,
    };
  }),
  deleteFromCloudinary: vi.fn(async () => true),
  fetchBufferFromCloudinaryUrl: vi.fn(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([600, 800]);
    return Buffer.from(await doc.save());
  }),
}));

vi.mock("../src/models/user.model.js", async () => {
  const bcrypt = (await import("bcryptjs")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const crypto = (await import("crypto")).default;
  const { env } = await import("../src/config/env.js");

  class MockUser {
    constructor(data) {
      this._id = new mongoose.Types.ObjectId();
      this.name = data.name;
      this.email = data.email.toLowerCase();
      this.passwordHash = data.passwordHash;
      this.refreshTokenHash = null;
      this.resetPasswordTokenHash = null;
      this.resetPasswordExpiresAt = null;
      this.createdAt = new Date();
      this.updatedAt = new Date();
    }
    async comparePassword(plain) {
      return bcrypt.compare(plain, this.passwordHash);
    }
    generateAccessToken() {
      return jwt.sign({ _id: this._id.toString(), email: this.email, name: this.name }, env.jwtAccessSecret, { expiresIn: "1d" });
    }
    generateRefreshToken() {
      return jwt.sign({ _id: this._id.toString() }, env.jwtRefreshSecret, { expiresIn: "7d" });
    }
    createPasswordResetToken() {
      const raw = crypto.randomBytes(32).toString("hex");
      this.resetPasswordTokenHash = crypto.createHash("sha256").update(raw).digest("hex");
      this.resetPasswordExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
      return raw;
    }
    async save() {
      if (this.passwordHash && !this.passwordHash.startsWith("$2")) {
        this.passwordHash = await bcrypt.hash(this.passwordHash, 4);
      }
      this.updatedAt = new Date();
      users.set(this._id.toString(), this);
      return this;
    }
  }

  return {
    User: {
      hashToken: (t) => crypto.createHash("sha256").update(t).digest("hex"),
      create: async (data) => {
        const u = new MockUser(data);
        await u.save();
        return u;
      },
      findOne: (query) => {
        const exec = async () => {
          for (const u of users.values()) {
            if (query.email && u.email === query.email.toLowerCase()) return u;
            if (
              query.resetPasswordTokenHash &&
              u.resetPasswordTokenHash === query.resetPasswordTokenHash &&
              u.resetPasswordExpiresAt > new Date()
            ) {
              return u;
            }
          }
          return null;
        };
        return { select: () => exec(), then: (res, rej) => exec().then(res, rej) };
      },
      findById: (id) => {
        const exec = async () => users.get(String(id)) || null;
        return { select: () => exec(), then: (res, rej) => exec().then(res, rej) };
      },
      findByIdAndUpdate: async (id, update) => {
        const u = users.get(String(id));
        if (u && update?.$set) Object.assign(u, update.$set);
        return u;
      },
    },
  };
});

vi.mock("../src/models/pdf.model.js", () => {
  const match = (doc, filter) => {
    if (filter._id && doc._id.toString() !== String(filter._id)) return false;
    if (filter.owner && doc.owner.toString() !== String(filter.owner)) return false;
    if (filter.status && doc.status !== filter.status) return false;
    if (filter.name?.$regex) {
      if (!new RegExp(filter.name.$regex, filter.name.$options || "").test(doc.name)) return false;
    }
    return true;
  };

  return {
    Pdf: {
      create: async (data) => {
        const doc = {
          _id: new mongoose.Types.ObjectId(),
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
          markModified: () => {},
          save: async function () {
            this.updatedAt = new Date();
            pdfs.set(this._id.toString(), this);
            return this;
          },
        };
        pdfs.set(doc._id.toString(), doc);
        return doc;
      },
      findOne: async (filter) => {
        for (const doc of pdfs.values()) {
          if (match(doc, filter)) return doc;
        }
        return null;
      },
      find: (filter = {}) => {
        const list = [...pdfs.values()].filter((d) => match(d, filter));
        const chain = {
          sort: () => chain,
          skip: () => chain,
          limit: () => chain,
          select: async () => list,
          then: (res, rej) => Promise.resolve(list).then(res, rej),
        };
        return chain;
      },
      countDocuments: async (filter = {}) =>
        [...pdfs.values()].filter((d) => match(d, filter)).length,
      aggregate: async () => [],
      deleteOne: async (filter) => {
        for (const [k, doc] of pdfs.entries()) {
          if (match(doc, filter)) {
            pdfs.delete(k);
            return { deletedCount: 1 };
          }
        }
        return { deletedCount: 0 };
      },
    },
  };
});

vi.mock("../src/models/signature.model.js", () => ({
  Signature: {
    find: (filter) => {
      const list = [...signatures.values()].filter(
        (s) => s.owner.toString() === String(filter.owner)
      );
      return { sort: async () => list };
    },
    countDocuments: async (filter) =>
      [...signatures.values()].filter((s) => s.owner.toString() === String(filter.owner)).length,
    create: async (data) => {
      const sig = { _id: new mongoose.Types.ObjectId(), ...data, createdAt: new Date() };
      signatures.set(sig._id.toString(), sig);
      return sig;
    },
    findOneAndDelete: async (filter) => {
      const s = signatures.get(String(filter._id));
      if (s && s.owner.toString() === String(filter.owner)) {
        signatures.delete(String(filter._id));
        return s;
      }
      return null;
    },
  },
}));

import app from "../src/app.js";

async function makeValidPdfBytes() {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  return Buffer.from(await doc.save());
}

describe("Backend API Security, Auth, Ownership & PDF Flows", () => {
  beforeEach(() => {
    users.clear();
    pdfs.clear();
    signatures.clear();
  });

  it("blocks unauthenticated access to protected PDF routes", async () => {
    const res = await request(app).get("/api/v1/pdfs");
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it("supports register, login, current user, and password reset flow", async () => {
    const regRes = await request(app).post("/api/v1/auth/register").send({
      name: "Alice Engineer",
      email: "alice@example.com",
      password: "Password123!",
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.user.email).toBe("alice@example.com");
    const token = regRes.body.data.accessToken;

    const meRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.name).toBe("Alice Engineer");

    const badLogin = await request(app).post("/api/v1/auth/login").send({
      email: "alice@example.com",
      password: "wrong-password",
    });
    expect(badLogin.status).toBe(401);

    const forgotRes = await request(app).post("/api/v1/auth/forgot-password").send({
      email: "alice@example.com",
    });
    expect(forgotRes.status).toBe(200);
    const resetToken = forgotRes.body.data?.resetToken;
    expect(resetToken).toBeTruthy();

    const resetRes = await request(app).post("/api/v1/auth/reset-password").send({
      token: resetToken,
      password: "NewPassword456!",
    });
    expect(resetRes.status).toBe(200);

    const newLogin = await request(app).post("/api/v1/auth/login").send({
      email: "alice@example.com",
      password: "NewPassword456!",
    });
    expect(newLogin.status).toBe(200);
  });

  it("rejects invalid non-PDF upload (spoofed .pdf extension) and returns 400 JSON", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({
      name: "Bob",
      email: "bob@example.com",
      password: "Password123!",
    });
    const token = reg.body.data.accessToken;

    const fakePdf = Buffer.from("<html><script>alert(1)</script></html>");
    const res = await request(app)
      .post("/api/v1/pdfs")
      .set("Authorization", `Bearer ${token}`)
      .attach("pdfFile", fakePdf, { filename: "evil.pdf", contentType: "application/pdf" });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/%PDF/i);
  });

  it("enforces strict ownership on read, update, export, and delete", async () => {
    const userA = await request(app).post("/api/v1/auth/register").send({
      name: "Owner A",
      email: "a@example.com",
      password: "Password123!",
    });
    const userB = await request(app).post("/api/v1/auth/register").send({
      name: "Other B",
      email: "b@example.com",
      password: "Password123!",
    });

    const tokenA = userA.body.data.accessToken;
    const tokenB = userB.body.data.accessToken;

    const validPdf = await makeValidPdfBytes();
    const uploadRes = await request(app)
      .post("/api/v1/pdfs")
      .set("Authorization", `Bearer ${tokenA}`)
      .attach("pdfFile", validPdf, { filename: "contract.pdf", contentType: "application/pdf" });

    expect(uploadRes.status).toBe(201);
    const pdfId = uploadRes.body.data._id;

    // Invalid ObjectId returns clean 400
    const badIdRes = await request(app)
      .get("/api/v1/pdfs/not-a-valid-id")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(badIdRes.status).toBe(400);

    // User B cannot access, update, or delete User A's PDF
    const bGet = await request(app)
      .get(`/api/v1/pdfs/${pdfId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(bGet.status).toBe(404);

    const bUpdate = await request(app)
      .put(`/api/v1/pdfs/${pdfId}`)
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ name: "hijacked.pdf" });
    expect(bUpdate.status).toBe(404);

    const bDelete = await request(app)
      .delete(`/api/v1/pdfs/${pdfId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(bDelete.status).toBe(404);

    // User A can update and export valid PDF with fields
    const aUpdate = await request(app)
      .put(`/api/v1/pdfs/${pdfId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        status: "draft",
        fields: [
          {
            fieldType: "text",
            pageNumber: 1,
            position: { x: 40, y: 50 },
            width: 180,
            height: 36,
            label: "Full Name",
            value: "Owner A",
          },
        ],
      });
    expect(aUpdate.status).toBe(200);
    expect(aUpdate.body.data.status).toBe("draft");

    const exportRes = await request(app)
      .post(`/api/v1/pdfs/${pdfId}/export`)
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ markCompleted: true })
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });

    expect(exportRes.status).toBe(200);
    expect(exportRes.headers["content-type"]).toContain("application/pdf");
    expect(exportRes.body.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Verify Unicode / emoji filename streams cleanly via /file without ERR_INVALID_CHAR
    const unicodeUpload = await request(app)
      .post("/api/v1/pdfs")
      .set("Authorization", `Bearer ${tokenA}`)
      .attach("pdfFile", validPdf, {
        filename: Buffer.from("🚨 Resume — Test.pdf", "utf8").toString("latin1"),
        contentType: "application/pdf",
      });
    expect(unicodeUpload.status).toBe(201);
    const streamRes = await request(app)
      .get(`/api/v1/pdfs/${unicodeUpload.body.data._id}/file`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers["content-type"]).toContain("application/pdf");
  });

  it("manages reusable signatures and PDF tools (merge, compress, images-to-pdf) per user", async () => {
    const userA = await request(app).post("/api/v1/auth/register").send({
      name: "Sig Owner",
      email: "sig@example.com",
      password: "Password123!",
    });
    const token = userA.body.data.accessToken;

    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const sigRes = await request(app)
      .post("/api/v1/signatures")
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "Primary Sig",
        imageData: `data:image/png;base64,${pngBase64}`,
      });
    expect(sigRes.status).toBe(201);
    const sigId = sigRes.body.data._id;

    const listSig = await request(app)
      .get("/api/v1/signatures")
      .set("Authorization", `Bearer ${token}`);
    expect(listSig.status).toBe(200);
    expect(listSig.body.data).toHaveLength(1);

    const delSig = await request(app)
      .delete(`/api/v1/signatures/${sigId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(delSig.status).toBe(200);

    const pdf1 = await makeValidPdfBytes();
    const pdf2 = await makeValidPdfBytes();
    const mergeRes = await request(app)
      .post("/api/v1/tools/merge")
      .set("Authorization", `Bearer ${token}`)
      .attach("files", pdf1, "one.pdf")
      .attach("files", pdf2, "two.pdf")
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(mergeRes.status).toBe(200);
    const mergedDoc = await PDFDocument.load(mergeRes.body);
    expect(mergedDoc.getPageCount()).toBe(2);

    const pngBuf = Buffer.from(pngBase64, "base64");
    const imgRes = await request(app)
      .post("/api/v1/tools/images-to-pdf")
      .set("Authorization", `Bearer ${token}`)
      .attach("images", pngBuf, { filename: "pic.png", contentType: "image/png" })
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(imgRes.status).toBe(200);
    expect(imgRes.body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});
