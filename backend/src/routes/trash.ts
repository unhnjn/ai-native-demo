import { Router, Request, Response } from "express";
type TodoStatus = "TODO" | "IN_PROGRESS" | "DONE" | "DELETED";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import {
  isValidTransition,
  getTransitionError,
} from "../services/stateTransition";

const router = Router();

// All routes require auth
router.use(requireAuth);

const TODO_INCLUDE = {
  category: true,
  tags: { include: { tag: true } },
  reminders: { orderBy: { remindAt: "asc" as const } },
} as const;

function formatTodo(todo: any) {
  return {
    ...todo,
    tags: todo.tags.map((tt: any) => tt.tag),
  };
}

// GET /todos/trash — list soft-deleted todos for the authenticated user
router.get("/", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;

  try {
    const todos = await prisma.todo.findMany({
      where: { userId, isDeleted: true },
      include: TODO_INCLUDE,
      orderBy: { deletedAt: "desc" },
    });
    res.json(todos.map(formatTodo));
  } catch (err) {
    console.error("[Trash] List error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /todos/:id/restore — restore a soft-deleted todo (DELETED → TODO)
router.post("/:id/restore", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const { id } = req.params;

  try {
    const existing = await prisma.todo.findUnique({ where: { id } });
    if (!existing || !existing.isDeleted) {
      res.status(404).json({ error: "Deleted todo not found" });
      return;
    }
    if (existing.userId !== userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    // Validate transition: DELETED → TODO
    if (!isValidTransition(existing.status as TodoStatus, "TODO")) {
      res.status(422).json({
        error: getTransitionError(existing.status as TodoStatus, "TODO"),
      });
      return;
    }

    const todo = await prisma.todo.update({
      where: { id },
      data: {
        isDeleted: false,
        deletedAt: null,
        status: "TODO",
      },
      include: TODO_INCLUDE,
    });

    // Recreate reminder if dueDate is in the future
    if (todo.dueDate && todo.dueDate > new Date()) {
      const remindAt = new Date(todo.dueDate.getTime() - 60 * 60 * 1000);
      if (remindAt > new Date()) {
        await prisma.reminder.create({
          data: {
            todoId: todo.id,
            remindAt,
            channel: "EMAIL",
            isSent: false,
          },
        });
      }
    }

    const fresh = await prisma.todo.findUnique({
      where: { id },
      include: TODO_INCLUDE,
    });

    res.json(formatTodo(fresh));
  } catch (err) {
    console.error("[Trash] Restore error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /todos/:id/permanent — permanently delete a todo from trash
router.delete("/:id/permanent", async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId;
  const { id } = req.params;

  try {
    const existing = await prisma.todo.findUnique({ where: { id } });
    if (!existing || !existing.isDeleted) {
      res.status(404).json({ error: "Deleted todo not found" });
      return;
    }
    if (existing.userId !== userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    // Cascade deletes handle tags/reminders via Prisma schema onDelete: Cascade
    await prisma.todo.delete({ where: { id } });

    res.status(204).send();
  } catch (err) {
    console.error("[Trash] Permanent delete error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
