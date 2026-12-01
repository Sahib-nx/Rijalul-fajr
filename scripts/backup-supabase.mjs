/**
 * Non-destructive Supabase Backup & Storage Inventory Script
 *
 * Produces a timestamped directory under ./backups/<timestamp>/ containing:
 *   1. schema/setup_all.sql + SHA-256 checksum
 *   2. tables/*.json (all public tables)
 *   3. auth-users-metadata.json (user IDs, emails, metadata; no passwords)
 *   4. storage inventory in manifest.json (and actual object binaries under
 *      storage/<bucket>/<path> when --include-storage is passed)
 *   5. database.sql (full schema + auth + public + RLS dump via pg_dump when
 *      SUPABASE_DB_URL is set and pg_dump is installed on PATH)
 *
 * Usage:
 *   node scripts/backup-supabase.mjs
 *   node scripts/backup-supabase.mjs --include-storage
 */

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

const PUBLIC_TABLES = [
  "profiles",
  "chapters",
  "masjid_registration_details",
  "chapter_members",
  "posts",
  "post_images",
  "comments",
  "reactions",
  "events",
  "event_registrations",
  "resources",
  "notifications",
  "broadcast_notifications",
  "broadcast_notification_reads",
  "reports",
  "moderation_logs",
  "join_requests",
  "contact_messages",
];

const STORAGE_BUCKETS = [
  "community-media-pending",
  "community-media-public",
  "curated-assets",
];

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function fetchAllRows(admin, table) {
  const pageSize = 1000;
  let offset = 0;
  const all = [];

  while (true) {
    const { data, error } = await admin
      .from(table)
      .select("*")
      .range(offset, offset + pageSize - 1);

    if (error) {
      return { rows: null, error: error.message };
    }
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return { rows: all, error: null };
}

async function fetchAllAuthUsers(admin) {
  const users = [];
  let page = 1;
  const perPage = 1000;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) {
      return { users: null, error: error.message };
    }
    const batch = data?.users ?? [];
    for (const u of batch) {
      users.push({
        id: u.id,
        email: u.email ?? null,
        email_confirmed_at: u.email_confirmed_at ?? null,
        created_at: u.created_at,
        user_metadata: u.user_metadata ?? {},
      });
    }
    if (batch.length < perPage) break;
    page += 1;
  }

  return { users, error: null };
}

async function listBucketObjects(admin, bucket, prefix = "") {
  const { data, error } = await admin.storage.from(bucket).list(prefix, {
    limit: 1000,
    sortBy: { column: "name", order: "asc" },
  });
  if (error || !data) return [];

  const entries = [];
  for (const item of data) {
    const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id === null) {
      const nested = await listBucketObjects(admin, bucket, fullPath);
      entries.push(...nested);
    } else {
      entries.push({
        path: fullPath,
        sizeBytes: item.metadata?.size ?? null,
        mimeType: item.metadata?.mimetype ?? null,
        updatedAt: item.updated_at ?? null,
      });
    }
  }
  return entries;
}

function tryPgDump(outDir) {
  const dbUrl = process.env.SUPABASE_DB_URL;
  if (!dbUrl) {
    return {
      status: "skipped",
      reason:
        "SUPABASE_DB_URL is not set; JSON + schema snapshots exported, but password hashes in auth.users require pg_dump.",
    };
  }

  const dumpFile = path.join(outDir, "database.sql");
  try {
    execFileSync(
      "pg_dump",
      [
        dbUrl,
        "--no-owner",
        "--no-privileges",
        "--clean",
        "--if-exists",
        "--file",
        dumpFile,
      ],
      { stdio: "pipe", timeout: 120000 }
    );
    const stat = fs.statSync(dumpFile);
    return {
      status: "completed",
      file: "database.sql",
      sizeBytes: stat.size,
      sha256: sha256File(dumpFile),
    };
  } catch (err) {
    return {
      status: "failed",
      reason: err instanceof Error ? err.message : "pg_dump failed",
    };
  }
}

async function main() {
  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    console.error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment / .env.local."
    );
    process.exit(1);
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.resolve(process.cwd(), "backups", stamp);
  fs.mkdirSync(path.join(outDir, "tables"), { recursive: true });
  fs.mkdirSync(path.join(outDir, "schema"), { recursive: true });

  const schemaSrc = path.resolve(process.cwd(), "supabase/setup_all.sql");
  let schemaMeta = { status: "missing" };
  if (fs.existsSync(schemaSrc)) {
    const schemaDst = path.join(outDir, "schema/setup_all.sql");
    fs.copyFileSync(schemaSrc, schemaDst);
    schemaMeta = {
      status: "copied",
      file: "schema/setup_all.sql",
      sha256: sha256File(schemaDst),
    };
  }

  const pgDumpResult = tryPgDump(outDir);

  const tableSummary = {};
  for (const table of PUBLIC_TABLES) {
    const { rows, error } = await fetchAllRows(admin, table);
    if (error) {
      tableSummary[table] = { status: "skipped", reason: error };
      continue;
    }
    const tableFile = path.join(outDir, "tables", `${table}.json`);
    fs.writeFileSync(tableFile, JSON.stringify(rows, null, 2));
    tableSummary[table] = {
      status: "backed_up",
      rowCount: rows.length,
      sha256: sha256File(tableFile),
    };
  }

  const authRes = await fetchAllAuthUsers(admin);
  let authSummary;
  if (authRes.error || !authRes.users) {
    authSummary = { status: "skipped", reason: authRes.error };
  } else {
    const authFile = path.join(outDir, "auth-users-metadata.json");
    fs.writeFileSync(authFile, JSON.stringify(authRes.users, null, 2));
    authSummary = {
      status: "backed_up",
      userCount: authRes.users.length,
      sha256: sha256File(authFile),
    };
  }

  const includeStorage = process.argv.includes("--include-storage");
  const storageInventory = {};
  for (const bucket of STORAGE_BUCKETS) {
    const objects = await listBucketObjects(admin, bucket);
    if (includeStorage) {
      for (const obj of objects) {
        const { data: blob, error: dlErr } = await admin.storage
          .from(bucket)
          .download(obj.path);
        if (!dlErr && blob) {
          const dest = path.join(outDir, "storage", bucket, obj.path);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          const buf = Buffer.from(await blob.arrayBuffer());
          fs.writeFileSync(dest, buf);
          obj.downloaded = true;
          obj.sha256 = crypto.createHash("sha256").update(buf).digest("hex");
          obj.actualBytes = buf.length;
        } else {
          obj.downloaded = false;
          obj.downloadError = dlErr?.message ?? "Download failed";
        }
      }
    }
    storageInventory[bucket] = {
      objectCount: objects.length,
      totalBytes: objects.reduce((s, o) => s + (Number(o.sizeBytes) || 0), 0),
      objectsDownloaded: includeStorage,
      objects,
    };
  }

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        fullPostgresRestorable: pgDumpResult.status === "completed",
        storageObjectsIncluded: includeStorage,
        pgDump: pgDumpResult,
        schema: schemaMeta,
        authUsers: authSummary,
        tables: tableSummary,
        storage: storageInventory,
      },
      null,
      2
    )
  );

  console.log(`Backup and storage inventory written to ${outDir}`);
  console.log(
    `Full Postgres pg_dump restorable: ${pgDumpResult.status === "completed"}`
  );
}

await main();
