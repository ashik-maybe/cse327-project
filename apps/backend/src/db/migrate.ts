import postgres from "postgres";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { closeDb, dbClient } from "./client";
import { env } from "../env";

// Serialize concurrent migrators (e.g. multiple API replicas booting at
// once) with a session-level advisory lock on a dedicated connection.
// The lock is database-wide and released on unlock/disconnect, so a
// crashed migrator cannot wedge the others permanently.
const MIGRATION_LOCK_KEY = 918273646;
const lockClient = postgres(env.databaseUrl, { max: 1 });

let locked = false;
for (let attempt = 0; attempt < 120; attempt++) {
  const [row] = await lockClient<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) AS locked`;
  if (row?.locked) {
    locked = true;
    break;
  }
  await Bun.sleep(1000);
}
if (!locked) {
  await lockClient.end();
  throw new Error("Timed out waiting for the migration lock (another migrator may be running)");
}

try {
  await migrate(dbClient, { migrationsFolder: "./drizzle" });
  console.log("migrations applied");
} finally {
  await lockClient`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`.catch(() => undefined);
  await lockClient.end();
  await closeDb();
}
