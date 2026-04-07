import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";

const router = Router();

// All routes require auth
router.use(requireAuth);

const CreateTagSchema = z.object({
  name: z.string().min(1).max(50),
});

// GET /tags?search= — search tags by name
router.get("/", async (req: Request, res: Response): Promise<void> => {
  const search = typeof req.query.search === "string" ? req.query.search : undefined;

  try {
    const tags = await prisma.tag.findMany({
      where: search
        ? { name: { contains: search } }
        : undefined,
      orderBy: { name: "asc" },
      take: 50,
    });
    res.json(tags);
  } catch (err) {
    console.error("[Tags] List error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /tags — create a new tag (unique name globally)
router.post("/", async (req: Request, res: Response): Promise<void> => {
  const result = CreateTagSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Validation failed", issues: result.error.issues });
    return;
  }

  const { name } = result.data;

  try {
    // Upsert: if tag already exists return it
    const tag = await prisma.tag.upsert({
      where: { name },
      update: {},
      create: { name },
    });
    res.status(201).json(tag);
  } catch (err) {
    console.error("[Tags] Create error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
