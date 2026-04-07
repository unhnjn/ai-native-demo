import { prisma } from "../lib/prisma";

const INTERVAL_MS = 60 * 1000; // 60 seconds

async function sendPendingReminders(): Promise<void> {
  try {
    const now = new Date();

    // Find all unsent reminders whose remindAt time has passed,
    // and whose todo is not deleted/done
    const dueReminders = await prisma.reminder.findMany({
      where: {
        isSent: false,
        remindAt: { lte: now },
        todo: {
          isDeleted: false,
          status: { notIn: ["DONE", "DELETED"] },
        },
      },
      include: {
        todo: {
          include: { user: true },
        },
      },
    });

    for (const reminder of dueReminders) {
      // Mock email send
      console.log(
        `[ReminderWorker] Sending EMAIL reminder to ${reminder.todo.user.email}:`,
        {
          todoId: reminder.todoId,
          todoTitle: reminder.todo.title,
          remindAt: reminder.remindAt,
          channel: reminder.channel,
        }
      );

      // Mark as sent
      await prisma.reminder.update({
        where: { id: reminder.id },
        data: { isSent: true },
      });
    }

    if (dueReminders.length > 0) {
      console.log(
        `[ReminderWorker] Processed ${dueReminders.length} reminder(s)`
      );
    }
  } catch (err) {
    console.error("[ReminderWorker] Error processing reminders:", err);
  }
}

export function startReminderWorker(): void {
  console.log("[ReminderWorker] Starting — checking every 60 seconds");
  // Run immediately on start, then on interval
  void sendPendingReminders();
  setInterval(() => {
    void sendPendingReminders();
  }, INTERVAL_MS);
}
