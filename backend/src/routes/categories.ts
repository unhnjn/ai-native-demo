import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";

const router = Router();

// All routes require auth
router.use(requireAuth);

const MAX_CATEGORIES_PER_USER = 20;

const CreateCategorySchema = z.object({
  name: z.string().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  sortOrder: z.number().int().optional(),
});

const UpdateCategorySchema = CreateCategorySchema.partial();

// GET /categories — list all categories for the authenticated user
router.get("/", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;

  try {
    const categories = await prisma.category.findMany({
      where: { userId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    res.json(categories);
  } catch (err) {
    console.error("[Categories] List error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /categories — create a new category
router.post("/", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;

  const result = CreateCategorySchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Validation failed", issues: result.error.issues });
    return;
  }

  try {
    // Enforce max 20 categories per user
    const count = await prisma.category.count({ where: { userId } });
    if (count >= MAX_CATEGORIES_PER_USER) {
      res.status(422).json({
        error: `Maximum ${MAX_CATEGORIES_PER_USER} categories per user allowed`,
      });
      return;
    }

    const { name, color, sortOrder } = result.data;
    const category = await prisma.category.create({
      data: {
        userId,
        name,
        color: color ?? "#6366f1",
        sortOrder: sortOrder ?? 0,
      },
    });
    res.status(201).json(category);
  } catch (err) {
    console.error("[Categories] Create error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// PATCH /categories/:id — update a category
router.patch("/:id", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const { id } = req.params;

  const result = UpdateCategorySchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Validation failed", issues: result.error.issues });
    return;
  }

  try {
    const existing = await prisma.category.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: "Category not found" });
      return;
    }
    if (existing.userId !== userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const updated = await prisma.category.update({
      where: { id },
      data: result.data,
    });
    res.json(updated);
  } catch (err) {
    console.error("[Categories] Update error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /categories/:id — delete a category
router.delete("/:id", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const { id } = req.params;

  try {
    const existing = await prisma.category.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: "Category not found" });
      return;
    }
    if (existing.userId !== userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    await prisma.category.delete({ where: { id } });
    res.status(204).send();
  } catch (err) {
    console.error("[Categories] Delete error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
