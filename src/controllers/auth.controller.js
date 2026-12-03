import crypto from "crypto";
import { User } from "../models/user.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import asyncHandler from "../utils/asyncHandler.js";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

const cookieOptions = (maxAgeMs) => ({
  httpOnly: true,
  secure: env.isProduction,
  sameSite: env.isProduction ? "none" : "lax",
  maxAge: maxAgeMs,
  path: "/",
});

const sanitizeUser = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

async function issueTokensAndSetCookies(user, res) {
  const accessToken = user.generateAccessToken();
  const refreshToken = user.generateRefreshToken();

  user.refreshTokenHash = User.hashToken(refreshToken);
  await user.save({ validateBeforeSave: false });

  res.cookie("accessToken", accessToken, cookieOptions(24 * 60 * 60 * 1000));
  res.cookie("refreshToken", refreshToken, cookieOptions(7 * 24 * 60 * 60 * 1000));

  return { accessToken, refreshToken };
}

export const register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;

  const existing = await User.findOne({ email });
  if (existing) {
    throw new ApiError(409, "An account with this email already exists");
  }

  const user = await User.create({
    name,
    email,
    passwordHash: password,
  });

  const { accessToken } = await issueTokensAndSetCookies(user, res);

  return res.status(201).json(
    new ApiResponse(
      201,
      { user: sanitizeUser(user), accessToken },
      "Account created successfully"
    )
  );
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user) {
    throw new ApiError(401, "Invalid email or password");
  }

  const isValid = await user.comparePassword(password);
  if (!isValid) {
    throw new ApiError(401, "Invalid email or password");
  }

  const { accessToken } = await issueTokensAndSetCookies(user, res);

  return res.status(200).json(
    new ApiResponse(
      200,
      { user: sanitizeUser(user), accessToken },
      "Logged in successfully"
    )
  );
});

export const logout = asyncHandler(async (req, res) => {
  if (req.user?._id) {
    await User.findByIdAndUpdate(req.user._id, {
      $set: { refreshTokenHash: null },
    });
  }

  res.clearCookie("accessToken", cookieOptions(0));
  res.clearCookie("refreshToken", cookieOptions(0));

  return res
    .status(200)
    .json(new ApiResponse(200, null, "Logged out successfully"));
});

export const refreshAccessToken = asyncHandler(async (req, res) => {
  const incomingToken = req.cookies?.refreshToken || req.body?.refreshToken;
  if (!incomingToken) {
    throw new ApiError(401, "Refresh token is missing");
  }

  let decoded;
  try {
    decoded = jwt.verify(incomingToken, env.jwtRefreshSecret);
  } catch {
    throw new ApiError(401, "Invalid or expired refresh token");
  }

  const user = await User.findById(decoded._id).select("+refreshTokenHash");
  if (!user || !user.refreshTokenHash) {
    throw new ApiError(401, "Refresh session not found");
  }

  const incomingHash = User.hashToken(incomingToken);
  const a = Buffer.from(incomingHash, "hex");
  const b = Buffer.from(user.refreshTokenHash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new ApiError(401, "Refresh token mismatch");
  }

  const { accessToken } = await issueTokensAndSetCookies(user, res);
  return res.status(200).json(
    new ApiResponse(
      200,
      { user: sanitizeUser(user), accessToken },
      "Session refreshed"
    )
  );
});

export const getCurrentUser = asyncHandler(async (req, res) => {
  return res
    .status(200)
    .json(new ApiResponse(200, { user: sanitizeUser(req.user) }, "Current user"));
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email }).select(
    "+resetPasswordTokenHash +resetPasswordExpiresAt"
  );

  let devResetToken = null;
  if (user) {
    const rawToken = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });
    if (!env.isProduction) {
      devResetToken = rawToken;
      console.info(
        `[PasswordReset] Reset link for ${email}: ${env.clientUrl}/reset-password?token=${rawToken}`
      );
    }
  }

  return res.status(200).json(
    new ApiResponse(
      200,
      devResetToken
        ? {
            resetToken: devResetToken,
            resetUrl: `${env.clientUrl}/reset-password?token=${devResetToken}`,
          }
        : null,
      "If an account exists for that email, password reset instructions have been generated."
    )
  );
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body;
  const tokenHash = User.hashToken(token);

  const user = await User.findOne({
    resetPasswordTokenHash: tokenHash,
    resetPasswordExpiresAt: { $gt: new Date() },
  }).select("+passwordHash +resetPasswordTokenHash +resetPasswordExpiresAt");

  if (!user) {
    throw new ApiError(400, "Reset token is invalid or has expired");
  }

  user.passwordHash = password;
  user.resetPasswordTokenHash = null;
  user.resetPasswordExpiresAt = null;
  user.refreshTokenHash = null;
  await user.save();

  return res
    .status(200)
    .json(new ApiResponse(200, null, "Password has been reset successfully"));
});
