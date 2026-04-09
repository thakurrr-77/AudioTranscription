import { env } from "@my-better-t-app/env/server";
import { drizzle } from "drizzle-orm/node-postgres";
import pkg from "pg";
const { Pool } = pkg;

import * as schema from "./schema";

export function createDb() {
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: 200,                   // Increase max connections heavily
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000, // Wait up to 10s for an available connection
  });
  
  return drizzle(pool, { schema });
}

export const db = createDb();
