import { Router, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, AuthPayload } from "../middleware/auth";

const router = Router();

const LoginSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100),
});

function signAccessToken(payload: AuthPayload): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET not configured");
  return jwt.sign(payload, secret, {
    expiresIn: (process.env.JWT_EXPIRES_IN ?? "15m") as jwt.SignOptions["expiresIn"],
  });
}

function signRefreshToken(payload: AuthPayload): string {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) throw new Error("JWT_REFRESH_SECRET not configured");
  return jwt.sign(payload, secret, {
    expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN ?? "7d") as jwt.SignOptions["expiresIn"],
  });
}

// POST /auth/login — demo login: create user if not exists, return JWT
router.post("/login", async (req: Request, res: Response): Promise<void> => {
  const result = LoginSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Validation failed", issues: result.error.issues });
    return;
  }

  const { email, name } = result.data;

  try {
    // Upsert: create user if not exists, otherwise use existing
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, name },
    });

    const payload: AuthPayload = { userId: user.id, email: user.email };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    res.json({
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.createdAt,
      },
    });
  } catch (err) {
    console.error("[Auth] Login error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /auth/refresh — issue new access token using refresh token
router.post("/refresh", (req: Request, res: Response): void => {
  const { refreshToken } = req.body as { refreshToken?: string };

  if (!refreshToken) {
    res.status(400).json({ error: "refreshToken is required" });
    return;
  }

  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) {
    res.status(500).json({ error: "JWT_REFRESH_SECRET not configured" });
    return;
  }

  try {
    const payload = jwt.verify(refreshToken, secret) as AuthPayload;
    const newAccessToken = signAccessToken({
      userId: payload.userId,
      email: payload.email,
    });
    res.json({ accessToken: newAccessToken });
  } catch (err) {
    res.status(401).json({ error: "Invalid or expired refresh token" });
  }
});

// POST /auth/logout — client-side logout (stateless JWT; just acknowledge)
router.post("/logout", requireAuth, (_req: Request, res: Response): void => {
  res.json({ message: "Logged out successfully" });
});

export default router;
