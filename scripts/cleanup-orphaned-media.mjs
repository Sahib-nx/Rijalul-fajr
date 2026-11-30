/**
 * Orphaned & Abandoned Media Cleanup Utility
 *
 * Safely finds storage objects in `community-media-pending` and `curated-assets`
 * that are older than the configured age threshold (default: 24 hours) AND have
 * zero references in `post_images`, `events`, or `resources`.
 *
 * Defaults to DRY RUN (no deletions). Pass `--apply` to actually delete orphans.
 *
 * Usage:
 *   node scripts/cleanup-orphaned-media.mjs
 *   node scripts/cleanup-orphaned-media.mjs --apply --max-age-hours=24
 */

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

async function listBucketObjects(admin, bucket, prefix = "") {
  const { data, error } = await admin.storage.from(bucket).list(prefix, {
    limit: 1000,
    sortBy: { column: "name", order: "asc" },
  });
  if (error || !data) return [];

  const results = [];
  for (const item of data) {
    const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id === null) {
      const nested = await listBucketObjects(admin, bucket, fullPath);
      results.push(...nested);
    } else {
      results.push({
        path: fullPath,
        createdAt: item.created_at ?? item.updated_at ?? null,
        sizeBytes: Number(item.metadata?.size) || 0,
      });
    }
  }
  return results;
}

async function fetchAllColumnValues(admin, table, columns) {
  const rows = [];
  let offset = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await admin
      .from(table)
      .select(columns)
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Failed reading ${table}: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    offset += pageSize;
  }
  return rows;
}

function extractCuratedObjectPath(url) {
  if (!url) return null;
  const marker = "/storage/v1/object/public/curated-assets/";
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(
    url.slice(idx + marker.length).split("?")[0] ?? ""
  );
}

async function main() {
  loadEnvLocal();
  const apply = process.argv.includes("--apply");
  const ageArg = process.argv.find((a) => a.startsWith("--max-age-hours="));
  const maxAgeHours = Math.max(
    1,
    Number(ageArg ? ageArg.split("=")[1] : 24) || 24
  );
  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const [postImageRows, eventRows, resourceRows, pendingObjects, curatedObjects] =
    await Promise.all([
      fetchAllColumnValues(admin, "post_images", "storage_bucket, storage_path, thumbnail_path"),
      fetchAllColumnValues(admin, "events", "cover_image_url"),
      fetchAllColumnValues(admin, "resources", "document_url"),
      listBucketObjects(admin, "community-media-pending"),
      listBucketObjects(admin, "curated-assets"),
    ]);

  const referencedPending = new Set();
  for (const row of postImageRows) {
    if (row.storage_bucket === "community-media-pending") {
      if (row.storage_path) referencedPending.add(row.storage_path);
      if (row.thumbnail_path) referencedPending.add(row.thumbnail_path);
    }
  }

  const referencedCurated = new Set();
  for (const row of eventRows) {
    const p = extractCuratedObjectPath(row.cover_image_url);
    if (p) referencedCurated.add(p);
  }
  for (const row of resourceRows) {
    const p = extractCuratedObjectPath(row.document_url);
    if (p) referencedCurated.add(p);
  }

  const isOldEnough = (obj) => {
    if (!obj.createdAt) return false;
    const t = new Date(obj.createdAt).getTime();
    return Number.isFinite(t) && t < cutoffMs;
  };

  const orphanPending = pendingObjects.filter(
    (obj) => !referencedPending.has(obj.path) && isOldEnough(obj)
  );
  const orphanCurated = curatedObjects.filter(
    (obj) => !referencedCurated.has(obj.path) && isOldEnough(obj)
  );

  console.log(
    JSON.stringify(
      {
        mode: apply ? "APPLY" : "DRY_RUN",
        maxAgeHours,
        pendingScanned: pendingObjects.length,
        orphanPendingCount: orphanPending.length,
        orphanPendingBytes: orphanPending.reduce((s, o) => s + o.sizeBytes, 0),
        curatedScanned: curatedObjects.length,
        orphanCuratedCount: orphanCurated.length,
        orphanCuratedBytes: orphanCurated.reduce((s, o) => s + o.sizeBytes, 0),
      },
      null,
      2
    )
  );

  if (!apply) {
    console.log("Dry run complete. Re-run with --apply to remove unreferenced orphans.");
    return;
  }

  for (let i = 0; i < orphanPending.length; i += 100) {
    const batch = orphanPending.slice(i, i + 100).map((o) => o.path);
    const { error } = await admin.storage
      .from("community-media-pending")
      .remove(batch);
    if (error) {
      console.error("Failed removing pending batch:", error.message);
    }
  }

  for (let i = 0; i < orphanCurated.length; i += 100) {
    const batch = orphanCurated.slice(i, i + 100).map((o) => o.path);
    const { error } = await admin.storage.from("curated-assets").remove(batch);
    if (error) {
      console.error("Failed removing curated batch:", error.message);
    }
  }

  console.log("Orphan cleanup completed.");
}

await main();
