type TodoStatus = "TODO" | "IN_PROGRESS" | "DONE" | "DELETED";

const ALLOWED_TRANSITIONS: Record<TodoStatus, TodoStatus[]> = {
  TODO: ["IN_PROGRESS", "DELETED"],
  IN_PROGRESS: ["DONE", "TODO", "DELETED"],
  DONE: ["TODO"],
  DELETED: ["TODO"],
};

export function isValidTransition(from: TodoStatus, to: TodoStatus): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function getTransitionError(from: TodoStatus, to: TodoStatus): string {
  return `Invalid status transition from ${from} to ${to}. Allowed: ${
    ALLOWED_TRANSITIONS[from]?.join(", ") ?? "none"
  }`;
}
