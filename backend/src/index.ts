import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";

import authRouter from "./routes/auth";
import todosRouter from "./routes/todos";
import trashRouter from "./routes/trash";
import categoriesRouter from "./routes/categories";
import tagsRouter from "./routes/tags";
import { startReminderWorker } from "./services/reminderWorker";

const app = express();
const PORT = parseInt(process.env.PORT ?? "4000", 10);

// ── Global middleware ─────────────────────────────────────────────────────────

app.use(
  cors({
    origin: process.env.CORS_ORIGIN ?? "*",
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── Health check ──────────────────────────────────────────────────────────────

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// ── Routes ────────────────────────────────────────────────────────────────────

app.use("/auth", authRouter);

// Trash must be mounted BEFORE /todos/:id to avoid "trash" being treated as an id
app.use("/todos/trash", trashRouter);
app.use("/todos", todosRouter);

app.use("/categories", categoriesRouter);
app.use("/tags", tagsRouter);

// ── 404 handler ───────────────────────────────────────────────────────────────

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "Not found" });
});

// ── Global error handler ──────────────────────────────────────────────────────

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[Server] Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
});

// ── Start ─────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`[Server] Listening on http://localhost:${PORT}`);
  startReminderWorker();
});

export default app;
