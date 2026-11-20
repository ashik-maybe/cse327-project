import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";
import { env } from "../env";

const client = postgres(env.databaseUrl);
export const dbClient = drizzle(client, { schema });
export const closeDb = () => client.end();
