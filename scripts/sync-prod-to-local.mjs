/**
 * Replace the local SQLite database with a verified copy of the production Turso database.
 *
 * Usage:
 *   npm run db:sync-prod-to-local
 */

import { createClient } from "@libsql/client";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env.production.local");
const localDbPath = path.join(root, "data", "app.db");
const env = {};

for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
  const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
}

const url = env.TURSO_DATABASE_URL || process.env.TURSO_DATABASE_URL;
const authToken = env.TURSO_AUTH_TOKEN || process.env.TURSO_AUTH_TOKEN;
if (!url || !authToken) {
  console.error("Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN in .env.production.local");
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const tempDbPath = path.join(root, "data", `.app.db.sync-${stamp}`);
const backupDbPath = path.join(root, "data", `app.db.backup-${stamp}`);
const production = createClient({ url, authToken });
const local = createClient({ url: `file:${tempDbPath}` });

const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;
const lit = (value) => {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const buffer = value instanceof ArrayBuffer
      ? Buffer.from(value)
      : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    return `X'${buffer.toString("hex")}'`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
};

try {
  const objects = (
    await production.execute(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY rowid",
    )
  ).rows;
  const tables = objects.filter((object) => object.type === "table" && object.sql);
  const otherObjects = objects.filter((object) => object.type !== "table" && object.sql);

  await local.execute("PRAGMA foreign_keys=OFF");
  await local.executeMultiple(tables.map((table) => table.sql).join(";\n") + ";");

  const counts = {};
  for (const table of tables) {
    const name = String(table.name);
    const result = await production.execute(`SELECT * FROM ${ident(name)}`);
    const columns = result.columns.map(ident);
    const rows = result.rows;
    const statements = [];

    for (const row of rows) {
      const values = result.columns.map((column) => lit(row[column])).join(",");
      statements.push(
        `INSERT INTO ${ident(name)} (${columns.join(",")}) VALUES (${values});`,
      );
    }

    for (let i = 0; i < statements.length; i += 500) {
      await local.executeMultiple(statements.slice(i, i + 500).join("\n"));
    }

    const [{ count }] = (
      await local.execute(`SELECT count(*) AS count FROM ${ident(name)}`)
    ).rows;
    counts[name] = Number(count);
    if (counts[name] !== rows.length) {
      throw new Error(`${name}: copied ${counts[name]} rows, expected ${rows.length}`);
    }
    console.log(`  ${name}: ${counts[name]} rows`);
  }

  await local.executeMultiple(otherObjects.map((object) => object.sql).join(";\n") + ";");

  for (const [name, expected] of Object.entries(counts)) {
    const [{ count }] = (
      await production.execute(`SELECT count(*) AS count FROM ${ident(name)}`)
    ).rows;
    if (Number(count) !== expected) {
      throw new Error(`${name}: production changed during sync (${count} rows, expected ${expected})`);
    }
  }

  local.close();
  production.close();

  if (fs.existsSync(localDbPath)) {
    fs.copyFileSync(localDbPath, backupDbPath);
    console.log(`Backup: ${path.relative(root, backupDbPath)}`);
  }

  for (const suffix of ["-wal", "-shm", "-journal"]) {
    fs.rmSync(`${localDbPath}${suffix}`, { force: true });
  }
  fs.renameSync(tempDbPath, localDbPath);
  console.log(`Local database synced: ${path.relative(root, localDbPath)}`);
} catch (error) {
  local.close();
  production.close();
  fs.rmSync(tempDbPath, { force: true });
  console.error(`Sync failed: ${error.message}`);
  process.exit(1);
}
