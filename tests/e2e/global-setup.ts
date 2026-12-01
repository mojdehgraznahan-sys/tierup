// Creates, migrates and demo-seeds the `tierup_e2e` database before each end-to-end run, so every run starts
// from the same demo world. Requires the local Postgres from `npm run db:start`.
import { execSync } from "node:child_process";
import pg from "pg";
import { E2E_DB } from "./db-url";

const ADMIN_URL = "postgresql://tierup:tierup@localhost:5433/postgres";

export default async function setup() {
  const client = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await client.connect();
  } catch {
    throw new Error("Postgres isn't running on :5433. Start it with `npm run db:start`.");
  }
  const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = 'tierup_e2e'");
  if (!rowCount) await client.query("CREATE DATABASE tierup_e2e");
  await client.end();
  const env = { ...process.env, DATABASE_URL: E2E_DB, DIRECT_URL: E2E_DB };
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });
  execSync("npx tsx prisma/seed/index.ts", { env, stdio: "pipe" });
}
