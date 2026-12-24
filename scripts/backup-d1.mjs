#!/usr/bin/env node
// Fresh, verified on-demand D1 export used as the gate for destructive
// production migrations. Exports, gzips, verifies, uploads to R2, and writes
// BACKUP_REF to GITHUB_ENV when running in Actions.
import { execFileSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, statSync, appendFileSync } from "node:fs";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";

const arg = (flag, fallback = "") => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] || fallback : fallback;
};
const ROOT = process.env.APP_ROOT ? process.env.APP_ROOT.replace(/\/$/, "") : join(process.cwd(), "app");
const BACKEND = join(ROOT, "founder-os_backend");
const db = arg("--db", "waba-worker");
const bucket = "founder-os-db-backups";
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");
const key = `${arg("--prefix", "deploy-backups/pre-destructive")}-${stamp}.sql.gz`;
const work = join(process.env.RUNNER_TEMP || "/tmp/opencode", `dm-backup-${Date.now()}`);
mkdirSync(work, { recursive: true });
const sqlPath = join(work, "export.sql");
const gzPath = join(work, "export.sql.gz");

function wrangler(args) {
  return execFileSync("npx", ["--yes", "wrangler@4", ...args], {
    cwd: BACKEND,
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
}

console.log(`backup-d1: exporting ${db} (remote)…`);
wrangler(["d1", "export", db, "--remote", "--output", sqlPath]);
const raw = readFileSync(sqlPath, "utf8");
if (raw.length < 1000 || !/CREATE\s+TABLE/i.test(raw)) {
  throw new Error(`backup-d1: export looks invalid (${raw.length} bytes, no CREATE TABLE)`);
}
const tableCount = (raw.match(/CREATE\s+TABLE/gi) || []).length;
console.log(`backup-d1: exported ${raw.length} bytes, ${tableCount} table statements`);
await pipeline(createReadStream(sqlPath), createGzip({ level: 6 }), createWriteStream(gzPath));
if (!existsSync(gzPath) || statSync(gzPath).size < 100) throw new Error("backup-d1: gzip output missing/empty");
console.log(`backup-d1: uploading ${key} (${statSync(gzPath).size} bytes)…`);
wrangler(["r2", "object", "put", `${bucket}/${key}`, "--file", gzPath, "--remote"]);
console.log(`backup-d1: verified and uploaded s3://${bucket}/${key}`);
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `BACKUP_REF=${key}\n`);
else console.log(`BACKUP_REF=${key}`);
