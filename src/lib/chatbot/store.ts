import "server-only";

import { db } from "@/lib/db";
import type { ChatStore } from "./run";

export const prismaChatStore: ChatStore = {
  find: (id, ownerKey) => db.chatThread.findFirst({ where: { id, ownerKey }, select: { id: true, title: true } }),

  create: (ownerKey, title, lang) => db.chatThread.create({ data: { ownerKey, title, lang }, select: { id: true, title: true } }),

  async history(threadId, take) {
    const rows = await db.chatMessage.findMany({ where: { threadId }, orderBy: { createdAt: "desc" }, take, select: { role: true, content: true } });
    return rows.reverse();
  },

  async saveTurn(threadId, { question, answer, steps, lang }) {
    // Explicit times: both rows of one transaction would otherwise share now() and lose their order.
    const at = Date.now();
    const [, saved] = await db.$transaction([
      db.chatMessage.create({ data: { threadId, role: "USER", content: question, createdAt: new Date(at) } }),
      db.chatMessage.create({
        data: { threadId, role: "ASSISTANT", content: answer, steps: steps.map((s) => ({ ...s })), createdAt: new Date(at + 1) },
        select: { id: true },
      }),
      db.chatThread.update({ where: { id: threadId }, data: { lang, updatedAt: new Date(at) } }),
    ]);
    return saved.id;
  },
};
