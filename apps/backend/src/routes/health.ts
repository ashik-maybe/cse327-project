import { Elysia } from "elysia";
import { sql } from "drizzle-orm";
import { dbClient } from "../db/client";
import { hasRemoteConfig } from "../services/ai/openai.provider";

export const healthRoute = new Elysia()
  .get("/api/health", () => {
    // Liveness: process is up. Do not depend on DB or AI config.
    return { status: "ok" };
  })
  .get("/api/ready", async ({ set }) => {
    const ai = hasRemoteConfig() ? "configured" : "fallback";
    try {
      await dbClient.execute(sql`select 1`);
      return { status: "ok", db: "up", ai };
    } catch {
      set.status = 503;
      return { status: "not_ready", db: "down", ai };
    }
  });
