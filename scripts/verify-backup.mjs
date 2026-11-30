/**
 * Backup Verification Script
 *
 * Verifies integrity (JSON validity, row counts, SHA-256 checksums, schema
 * snapshot, and optional pg_dump SQL presence) of a backup folder produced by
 * scripts/backup-supabase.mjs.
 *
 * Usage:
 *   node scripts/verify-backup.mjs [path-to-backup-dir]
 *   node scripts/verify-backup.mjs --self-test
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function verifyBackupDirectory(backupDir) {
  const manifestPath = path.join(backupDir, "manifest.json");
  assert.ok(fs.existsSync(manifestPath), `Missing manifest.json in ${backupDir}`);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.ok(manifest.createdAt, "manifest.createdAt must exist");

  if (manifest.schema?.status === "copied") {
    const schemaPath = path.join(backupDir, manifest.schema.file);
    assert.ok(fs.existsSync(schemaPath), "Schema snapshot file missing");
    assert.equal(sha256File(schemaPath), manifest.schema.sha256, "Schema checksum mismatch");
  }

  let verifiedTables = 0;
  for (const [table, meta] of Object.entries(manifest.tables ?? {})) {
    if (meta.status !== "backed_up") continue;
    const tablePath = path.join(backupDir, "tables", `${table}.json`);
    assert.ok(fs.existsSync(tablePath), `Missing table export: ${table}.json`);
    assert.equal(sha256File(tablePath), meta.sha256, `Checksum mismatch for ${table}`);
    const parsed = JSON.parse(fs.readFileSync(tablePath, "utf8"));
    assert.ok(Array.isArray(parsed), `${table}.json must contain an array`);
    assert.equal(parsed.length, meta.rowCount, `Row count mismatch for ${table}`);
    verifiedTables++;
  }

  let hasFullSqlDump = false;
  if (manifest.pgDump?.status === "completed") {
    const dumpPath = path.join(backupDir, manifest.pgDump.file);
    assert.ok(fs.existsSync(dumpPath), "pg_dump database.sql missing");
    const content = fs.readFileSync(dumpPath, "utf8");
    assert.ok(content.length > 0, "database.sql must not be empty");
    assert.equal(sha256File(dumpPath), manifest.pgDump.sha256, "database.sql checksum mismatch");
    hasFullSqlDump = true;
  }

  let verifiedStorageFiles = 0;
  for (const [bucket, meta] of Object.entries(manifest.storage ?? {})) {
    if (!meta.objectsDownloaded) continue;
    for (const obj of meta.objects ?? []) {
      if (!obj.downloaded) continue;
      const objFile = path.join(backupDir, "storage", bucket, obj.path);
      assert.ok(fs.existsSync(objFile), `Missing storage object: ${bucket}/${obj.path}`);
      if (obj.sha256) {
        assert.equal(sha256File(objFile), obj.sha256, `Storage checksum mismatch: ${bucket}/${obj.path}`);
      }
      verifiedStorageFiles++;
    }
  }

  return {
    backupDir,
    verifiedTables,
    verifiedStorageFiles,
    hasFullSqlDump,
    fullPostgresRestorable: Boolean(manifest.fullPostgresRestorable && hasFullSqlDump),
  };
}

function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rijal-backup-test-"));
  try {
    fs.mkdirSync(path.join(tmpDir, "tables"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "schema"), { recursive: true });

    const schemaFile = path.join(tmpDir, "schema", "setup_all.sql");
    fs.writeFileSync(schemaFile, "create table if not exists public.profiles (id uuid primary key);");

    const dumpFile = path.join(tmpDir, "database.sql");
    fs.writeFileSync(dumpFile, "-- PostgreSQL database dump\nSELECT 1;\n");

    const profilesFile = path.join(tmpDir, "tables", "profiles.json");
    fs.writeFileSync(profilesFile, JSON.stringify([{ id: "00000000-0000-0000-0000-000000000001" }]));

    const storageSample = path.join(tmpDir, "storage", "community-media-public", "sample.webp");
    fs.mkdirSync(path.dirname(storageSample), { recursive: true });
    fs.writeFileSync(storageSample, "RIFF....WEBP");

    fs.writeFileSync(
      path.join(tmpDir, "manifest.json"),
      JSON.stringify({
        createdAt: new Date().toISOString(),
        fullPostgresRestorable: true,
        storageObjectsIncluded: true,
        pgDump: {
          status: "completed",
          file: "database.sql",
          sizeBytes: fs.statSync(dumpFile).size,
          sha256: sha256File(dumpFile),
        },
        schema: {
          status: "copied",
          file: "schema/setup_all.sql",
          sha256: sha256File(schemaFile),
        },
        tables: {
          profiles: {
            status: "backed_up",
            rowCount: 1,
            sha256: sha256File(profilesFile),
          },
        },
        storage: {
          "community-media-public": {
            objectCount: 1,
            totalBytes: fs.statSync(storageSample).size,
            objectsDownloaded: true,
            objects: [
              {
                path: "sample.webp",
                downloaded: true,
                sha256: sha256File(storageSample),
              },
            ],
          },
        },
      })
    );

    const summary = verifyBackupDirectory(tmpDir);
    assert.equal(summary.verifiedTables, 1);
    assert.equal(summary.verifiedStorageFiles, 1);
    assert.equal(summary.fullPostgresRestorable, true);
    console.log("✓ Backup verifier self-test passed:", summary);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (process.argv.includes("--self-test")) {
  runSelfTest();
} else {
  const targetArg = process.argv[2];
  let targetDir = targetArg ? path.resolve(targetArg) : null;
  if (!targetDir) {
    const backupsRoot = path.resolve(process.cwd(), "backups");
    if (!fs.existsSync(backupsRoot)) {
      console.error("No ./backups directory found. Run node scripts/backup-supabase.mjs first.");
      process.exit(1);
    }
    const entries = fs
      .readdirSync(backupsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    if (entries.length === 0) {
      console.error("No backup snapshots found inside ./backups.");
      process.exit(1);
    }
    targetDir = path.join(backupsRoot, entries[entries.length - 1]);
  }
  const result = verifyBackupDirectory(targetDir);
  console.log("Backup verification passed:", JSON.stringify(result, null, 2));
}
