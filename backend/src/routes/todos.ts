import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import {
  isValidTransition,
  getTransitionError,
} from "../services/stateTransition";

const router = Router();
router.use(requireAuth);

const VALID_STATUSES = ["TODO", "IN_PROGRESS", "DONE", "DELETED"] as const;
const VALID_PRIORITIES = ["HIGH", "MEDIUM", "LOW"] as const;

type TodoStatus = typeof VALID_STATUSES[number];
type Priority = typeof VALID_PRIORITIES[number];

const CreateTodoSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().optional(),
  priority: z.enum(VALID_PRIORITIES).optional(),
  dueDate: z.string().datetime().optional(),
  categoryId: z.string().uuid().optional(),
  tagIds: z.array(z.string().uuid()).optional(),
});

const UpdateTodoSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().optional(),
  priority: z.enum(VALID_PRIORITIES).optional(),
  status: z.enum(VALID_STATUSES).optional(),
  dueDate: z.string().datetime().nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  tagIds: z.array(z.string().uuid()).optional(),
  sortOrder: z.number().int().optional(),
});

const SORT_MAP: Record<string, object> = {
  created_at_desc: { createdAt: "desc" },
  created_at_asc: { createdAt: "asc" },
  updated_at_desc: { updatedAt: "desc" },
  updated_at_asc: { updatedAt: "asc" },
  due_date_asc: { dueDate: "asc" },
  due_date_desc: { dueDate: "desc" },
  sort_order_asc: { sortOrder: "asc" },
};

const TODO_INCLUDE = {
  category: true,
  tags: { include: { tag: true } },
  reminders: { where: { isSent: false }, orderBy: { remindAt: "asc" as const } },
} as const;

function formatTodo(todo: any) {
  return { ...todo, tags: todo.tags.map((tt: any) => tt.tag) };
}

async function createReminderForTodo(todoId: string, dueDate: Date): Promise<void> {
  const remindAt = new Date(dueDate.getTime() - 60 * 60 * 1000);
  if (remindAt > new Date()) {
    await prisma.reminder.create({ data: { todoId, remindAt, channel: "EMAIL", isSent: false } });
  }
}

async function cancelPendingReminders(todoId: string): Promise<void> {
  await prisma.reminder.updateMany({ where: { todoId, isSent: false }, data: { isSent: true } });
}

// GET /todos
router.get("/", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const rawStatus = req.query.status;
  const rawPriority = req.query.priority;
  const rawCategory = req.query.category_id;
  const sort = typeof req.query.sort === "string" ? req.query.sort : "created_at_desc";

  const statuses = rawStatus
    ? (Array.isArray(rawStatus) ? rawStatus : [rawStatus]) as string[]
    : [];
  const priorities = rawPriority
    ? (Array.isArray(rawPriority) ? rawPriority : [rawPriority]) as string[]
    : [];
  const categoryIds = rawCategory
    ? (Array.isArray(rawCategory) ? rawCategory : [rawCategory]) as string[]
    : [];

  for (const s of statuses) {
    if (!VALID_STATUSES.includes(s as TodoStatus)) {
      res.status(400).json({ error: `Invalid status: ${s}` }); return;
    }
  }
  for (const p of priorities) {
    if (!VALID_PRIORITIES.includes(p as Priority)) {
      res.status(400).json({ error: `Invalid priority: ${p}` }); return;
    }
  }

  try {
    const todos = await prisma.todo.findMany({
      where: {
        userId,
        isDeleted: false,
        ...(statuses.length > 0 && { status: { in: statuses } }),
        ...(priorities.length > 0 && { priority: { in: priorities } }),
        ...(categoryIds.length > 0 && { categoryId: { in: categoryIds } }),
      },
      include: TODO_INCLUDE,
      orderBy: SORT_MAP[sort] ?? { createdAt: "desc" },
    });
    res.json(todos.map(formatTodo));
  } catch (err) {
    console.error("[Todos] List error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /todos
router.post("/", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const result = CreateTodoSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Validation failed", issues: result.error.issues }); return;
  }

  const { title, description, priority, dueDate, categoryId, tagIds } = result.data;

  try {
    if (categoryId) {
      const cat = await prisma.category.findUnique({ where: { id: categoryId } });
      if (!cat) { res.status(404).json({ error: "Category not found" }); return; }
      if (cat.userId !== userId) { res.status(403).json({ error: "Forbidden" }); return; }
    }

    if (tagIds && tagIds.length > 0) {
      const foundTags = await prisma.tag.findMany({ where: { id: { in: tagIds } } });
      if (foundTags.length !== tagIds.length) {
        res.status(400).json({ error: "One or more tag IDs are invalid" }); return;
      }
    }

    const parsedDueDate = dueDate ? new Date(dueDate) : undefined;

    const todo = await prisma.todo.create({
      data: {
        userId,
        title,
        description,
        priority: priority ?? "MEDIUM",
        dueDate: parsedDueDate,
        categoryId: categoryId ?? null,
        tags: tagIds && tagIds.length > 0
          ? { create: tagIds.map((tagId: string) => ({ tagId })) }
          : undefined,
      },
      include: TODO_INCLUDE,
    });

    if (parsedDueDate) await createReminderForTodo(todo.id, parsedDueDate);

    const fresh = await prisma.todo.findUnique({ where: { id: todo.id }, include: TODO_INCLUDE });
    res.status(201).json(formatTodo(fresh));
  } catch (err) {
    console.error("[Todos] Create error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /todos/:id
router.get("/:id", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const { id } = req.params;
  try {
    const todo = await prisma.todo.findUnique({ where: { id }, include: TODO_INCLUDE });
    if (!todo) { res.status(404).json({ error: "Todo not found" }); return; }
    if (todo.userId !== userId) { res.status(403).json({ error: "Forbidden" }); return; }
    res.json(formatTodo(todo));
  } catch (err) {
    console.error("[Todos] Get error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// PATCH /todos/:id
router.patch("/:id", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const { id } = req.params;
  const result = UpdateTodoSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Validation failed", issues: result.error.issues }); return;
  }

  const { title, description, priority, status, dueDate, categoryId, tagIds, sortOrder } = result.data;

  try {
    const existing = await prisma.todo.findUnique({ where: { id } });
    if (!existing) { res.status(404).json({ error: "Todo not found" }); return; }
    if (existing.userId !== userId) { res.status(403).json({ error: "Forbidden" }); return; }

    if (status !== undefined && status !== existing.status) {
      if (!isValidTransition(existing.status as TodoStatus, status)) {
        res.status(422).json({ error: getTransitionError(existing.status as TodoStatus, status) }); return;
      }
    }

    if (categoryId != null) {
      const cat = await prisma.category.findUnique({ where: { id: categoryId } });
      if (!cat) { res.status(404).json({ error: "Category not found" }); return; }
      if (cat.userId !== userId) { res.status(403).json({ error: "Forbidden" }); return; }
    }

    if (tagIds !== undefined && tagIds.length > 0) {
      const foundTags = await prisma.tag.findMany({ where: { id: { in: tagIds } } });
      if (foundTags.length !== tagIds.length) {
        res.status(400).json({ error: "One or more tag IDs are invalid" }); return;
      }
    }

    const updateData: Record<string, unknown> = {};
    if (title !== undefined) updateData.title = title;
    if (description !== undefined) updateData.description = description;
    if (priority !== undefined) updateData.priority = priority;
    if (sortOrder !== undefined) updateData.sortOrder = sortOrder;
    if (categoryId !== undefined) updateData.categoryId = categoryId;

    const parsedDueDate =
      dueDate === null ? null : dueDate !== undefined ? new Date(dueDate) : undefined;
    if (parsedDueDate !== undefined) updateData.dueDate = parsedDueDate;

    const newStatus = status !== undefined ? status : existing.status as TodoStatus;
    const oldStatus = existing.status as TodoStatus;

    if (status !== undefined && status !== oldStatus) {
      updateData.status = status;
      if (newStatus === "DONE") await cancelPendingReminders(id);
      if (oldStatus === "DONE" && newStatus === "TODO") {
        const effectiveDueDate = parsedDueDate !== undefined ? parsedDueDate : existing.dueDate;
        if (effectiveDueDate && effectiveDueDate > new Date()) {
          await createReminderForTodo(id, effectiveDueDate);
        }
      }
    }

    await prisma.$transaction(async (tx) => {
      if (tagIds !== undefined) {
        await tx.todoTag.deleteMany({ where: { todoId: id } });
        if (tagIds.length > 0) {
          await tx.todoTag.createMany({ data: tagIds.map((tagId: string) => ({ todoId: id, tagId })) });
        }
      }
      await tx.todo.update({ where: { id }, data: updateData });
    });

    if (parsedDueDate !== undefined && newStatus !== "DONE" && newStatus !== "DELETED") {
      await cancelPendingReminders(id);
      if (parsedDueDate !== null && parsedDueDate > new Date()) {
        await createReminderForTodo(id, parsedDueDate);
      }
    }

    const fresh = await prisma.todo.findUnique({ where: { id }, include: TODO_INCLUDE });
    res.json(formatTodo(fresh));
  } catch (err) {
    console.error("[Todos] Update error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /todos/:id — soft delete
router.delete("/:id", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const { id } = req.params;
  try {
    const existing = await prisma.todo.findUnique({ where: { id } });
    if (!existing || existing.isDeleted) { res.status(404).json({ error: "Todo not found" }); return; }
    if (existing.userId !== userId) { res.status(403).json({ error: "Forbidden" }); return; }

    if (!isValidTransition(existing.status as TodoStatus, "DELETED")) {
      res.status(422).json({ error: getTransitionError(existing.status as TodoStatus, "DELETED") }); return;
    }

    await cancelPendingReminders(id);
    const todo = await prisma.todo.update({
      where: { id },
      data: { isDeleted: true, deletedAt: new Date(), status: "DELETED" },
      include: TODO_INCLUDE,
    });
    res.json(formatTodo(todo));
  } catch (err) {
    console.error("[Todos] Delete error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
