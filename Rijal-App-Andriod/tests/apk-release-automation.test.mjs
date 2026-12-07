import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const routingMod = await import("../scripts/release-routing.mjs");
const manifestMod = await import("../scripts/apk-release-manifest.mjs");
const apkUpdater = await import("@/lib/apk-updater");

const PROJECT_ROOT = path.resolve(import.meta.dirname, "..");

function makeSampleManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    packageId: "org.rijalalfajr.kashmir",
    version: "1.0.1",
    versionCode: 4,
    fingerprint: "fp-hash-vc4",
    apkUrl:
      "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/android-vc4/rijal-al-fajr-v1.0.1-vc4.apk",
    sha256: "a".repeat(64),
    sizeBytes: 12345678,
    releaseNotes: "Stage B automated release",
    publishedAt: "2026-12-07T14:30:00.000Z",
    ...overrides,
  };
}

describe("Stage B release routing & manifest generation", () => {
  it("resolves Android-specific managed runtime fingerprint from current app.json", async () => {
    const appMeta = routingMod.readAppConfigMetadata(PROJECT_ROOT);
    assert.equal(appMeta.version, "1.0.1");
    assert.equal(appMeta.versionCode, 4);
    assert.equal(appMeta.packageId, "org.rijalalfajr.kashmir");
    assert.equal(appMeta.runtimePolicy, "fingerprint");

    const appJson = JSON.parse(
      fs
        .readFileSync(path.join(PROJECT_ROOT, "app.json"), "utf8")
        .replace(/^\uFEFF/, "")
    );
    assert.equal(
      appJson.expo.android.permissions.includes("REQUEST_INSTALL_PACKAGES"),
      true
    );

    const resolved = await routingMod.resolveAndroidRuntimeFingerprint(
      PROJECT_ROOT
    );
    assert.equal(resolved.workflow, "managed");
    assert.match(resolved.runtimeVersion, /^[0-9a-f]{40}$/);

    // Relative and absolute projectRoot inputs must yield identical fingerprints
    const resolvedRelative = await routingMod.resolveAndroidRuntimeFingerprint(
      "."
    );
    assert.equal(resolvedRelative.runtimeVersion, resolved.runtimeVersion);

    // Verify all-platform fingerprint is NOT blindly treated as equal
    const fpPkg = await import("@expo/fingerprint");
    const allPlatformFp = await fpPkg.createFingerprintAsync(PROJECT_ROOT);
    assert.notEqual(resolved.runtimeVersion, allPlatformFp.hash);
  });

  it("routes JS-only compatible updates to OTA and native changes to APK", () => {
    const live = makeSampleManifest({
      version: "1.0.1",
      versionCode: 4,
      fingerprint: "fp-hash-vc4",
    });

    // Compatible JS update -> OTA
    const otaDecision = routingMod.decideReleaseStrategy({
      currentFingerprint: "fp-hash-vc4",
      currentVersionCode: 4,
      currentVersion: "1.0.1",
      currentPackageId: "org.rijalalfajr.kashmir",
      latestManifest: live,
    });
    assert.equal(otaDecision.strategy, "ota");
    assert.equal(otaDecision.reason, "native_compatible");

    // Native fingerprint changed + bumped versionCode -> APK
    const apkDecision = routingMod.decideReleaseStrategy({
      currentFingerprint: "fp-hash-vc5",
      currentVersionCode: 5,
      currentVersion: "1.0.2",
      currentPackageId: "org.rijalalfajr.kashmir",
      latestManifest: live,
    });
    assert.equal(apkDecision.strategy, "apk");
    assert.equal(apkDecision.reason, "native_fingerprint_changed");
    assert.equal(apkDecision.versionCodeBumpRequired, false);
    assert.equal(apkDecision.releaseTag, "android-vc5");
    assert.equal(apkDecision.apkFilename, "rijal-al-fajr-v1.0.2-vc5.apk");

    // Native fingerprint changed WITHOUT versionCode bump -> NEVER OTA, flags bump required
    const unbumpedNative = routingMod.decideReleaseStrategy({
      currentFingerprint: "fp-hash-vc5",
      currentVersionCode: 4,
      currentVersion: "1.0.1",
      currentPackageId: "org.rijalalfajr.kashmir",
      latestManifest: live,
    });
    assert.equal(unbumpedNative.strategy, "apk");
    assert.equal(unbumpedNative.versionCodeBumpRequired, true);

    // Explicit OTA dispatch must refuse native-incompatible changes
    assert.throws(
      () =>
        routingMod.decideReleaseStrategy({
          currentFingerprint: "fp-hash-vc5",
          currentVersionCode: 5,
          currentVersion: "1.0.2",
          currentPackageId: "org.rijalalfajr.kashmir",
          latestManifest: live,
          requestedMode: "ota",
        }),
      /OTA-only release is not allowed/
    );

    // VersionCode bumped without fingerprint change -> APK
    const versionBumpDecision = routingMod.decideReleaseStrategy({
      currentFingerprint: "fp-hash-vc4",
      currentVersionCode: 5,
      currentVersion: "1.0.2",
      currentPackageId: "org.rijalalfajr.kashmir",
      latestManifest: live,
    });
    assert.equal(versionBumpDecision.strategy, "apk");
    assert.equal(versionBumpDecision.reason, "version_code_bumped");

    // Bootstrap when latest.json returns null -> APK
    const bootstrapDecision = routingMod.decideReleaseStrategy({
      currentFingerprint: "fp-hash-vc4",
      currentVersionCode: 4,
      currentVersion: "1.0.1",
      currentPackageId: "org.rijalalfajr.kashmir",
      latestManifest: null,
    });
    assert.equal(bootstrapDecision.strategy, "apk");
    assert.equal(bootstrapDecision.reason, "bootstrap_missing_manifest");
    assert.equal(bootstrapDecision.releaseTag, "android-vc4");
  });

  it("fails closed on manifest fetch errors except 404 bootstrap", async () => {
    const missing = await routingMod.fetchCurrentLatestManifest(
      "https://example.test/latest.json",
      async () => new Response("Not Found", { status: 404 })
    );
    assert.equal(missing.exists, false);
    assert.equal(missing.manifest, null);

    await assert.rejects(
      () =>
        routingMod.fetchCurrentLatestManifest(
          "https://example.test/latest.json",
          async () => new Response("Bad Gateway", { status: 502 })
        ),
      /HTTP 502/
    );

    await assert.rejects(
      () =>
        routingMod.fetchCurrentLatestManifest(
          "https://example.test/latest.json",
          async () => new Response("{invalid json", { status: 200 })
        ),
      /invalid JSON/
    );
  });

  it("extracts EAS build artifacts, verifies APK binary, and produces manifest compatible with app updater", async () => {
    const extracted = manifestMod.extractEasBuildArtifact(
      JSON.stringify([
        {
          id: "build-123",
          status: "FINISHED",
          artifacts: {
            buildUrl: "https://expo.dev/artifacts/eas/sample-release.apk",
          },
          appVersion: "1.0.1",
          appBuildVersion: "4",
        },
      ])
    );
    assert.equal(
      extracted.buildUrl,
      "https://expo.dev/artifacts/eas/sample-release.apk"
    );

    assert.throws(
      () =>
        manifestMod.extractEasBuildArtifact(
          JSON.stringify({ id: "b1", status: "errored", artifacts: {} })
        ),
      /did not finish cleanly/
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rijal-apk-test-"));
    try {
      const apkPath = path.join(tmpDir, "rijal-al-fajr-v1.0.1-vc4.apk");
      const badPath = path.join(tmpDir, "not-an-apk.apk");
      const apkPayload = Buffer.from(
        "PK\x03\x04synthetic-signed-android-apk-content-for-stage-b"
      );
      fs.writeFileSync(apkPath, apkPayload);
      fs.writeFileSync(badPath, "<html>502 error</html>");

      const expectedSha = crypto
        .createHash("sha256")
        .update(apkPayload)
        .digest("hex");

      const verified = await manifestMod.verifyApkBinaryFile(apkPath);
      assert.equal(verified.sha256, expectedSha);
      assert.equal(verified.sizeBytes, apkPayload.length);

      await assert.rejects(
        () => manifestMod.verifyApkBinaryFile(badPath),
        /valid APK\/ZIP binary header/
      );

      const generated = manifestMod.buildLatestManifest({
        version: "1.0.1",
        versionCode: 4,
        fingerprint: "9e1f27cf8658a659fbd5d53372447ce89bd48516",
        releaseTag: "android-vc4",
        apkFilename: "rijal-al-fajr-v1.0.1-vc4.apk",
        sha256: verified.sha256,
        sizeBytes: verified.sizeBytes,
        releaseNotes: "Transitional signed APK with in-app installer support.",
      });

      // Verify exact schema compatibility with the Android app's apk-updater.ts
      const clientValidated = apkUpdater.parseAndValidateApkManifest(generated);
      assert.equal(clientValidated.versionCode, 4);
      assert.equal(clientValidated.version, "1.0.1");
      assert.equal(
        clientValidated.apkUrl,
        "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/android-vc4/rijal-al-fajr-v1.0.1-vc4.apk"
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("parses prefixed/suffixed EAS build JSON outputs safely and rejects arbitrary URLs or malformed output", () => {
    const prefixedSingleObject = [
      "[1/2] Waiting for EAS build...",
      '{"note":"cli update available"}',
      "Build finished at https://arbitrary.example.com/not-the-artifact",
      JSON.stringify({
        id: "build-obj-1",
        status: "finished",
        artifacts: {
          buildUrl: "https://expo.dev/artifacts/eas/prefixed-build.apk",
        },
        appVersion: "1.0.1",
        appBuildVersion: "4",
      }),
      "Done!",
    ].join("\n");

    const parsedPrefixed =
      manifestMod.extractEasBuildArtifact(prefixedSingleObject);
    assert.equal(
      parsedPrefixed.buildUrl,
      "https://expo.dev/artifacts/eas/prefixed-build.apk"
    );
    assert.equal(parsedPrefixed.buildId, "build-obj-1");

    const prefixedArrayOutput =
      "Checking build [1/1]\n" +
      JSON.stringify([
        {
          id: "build-arr-1",
          status: "finished",
          artifacts: {
            buildUrl: "https://expo.dev/artifacts/eas/array-build.apk",
          },
        },
      ]);
    assert.equal(
      manifestMod.extractEasBuildArtifact(prefixedArrayOutput).buildUrl,
      "https://expo.dev/artifacts/eas/array-build.apk"
    );

    assert.throws(
      () =>
        manifestMod.extractEasBuildArtifact(
          "Build logs with https://evil.example.com/app.apk but no JSON"
        ),
      /Unable to parse EAS build JSON/
    );
    assert.throws(
      () =>
        manifestMod.extractEasBuildArtifact(
          JSON.stringify({
            id: "b-bad-url",
            status: "finished",
            artifacts: {
              buildUrl: "http://insecure.example.com/app.apk",
            },
          })
        ),
      /clean HTTPS URL/
    );
  });

  it("validates partial-release recovery metadata, checksum sidecars, and published latest.json parity", () => {
    const expectedSha = "b".repeat(64);
    const validSidecar = `${expectedSha.toUpperCase()}  rijal-al-fajr-v1.0.1-vc4.apk\n`;
    assert.equal(
      manifestMod.parseSha256Sidecar(
        validSidecar,
        "rijal-al-fajr-v1.0.1-vc4.apk"
      ),
      expectedSha
    );

    assert.throws(
      () =>
        manifestMod.parseSha256Sidecar(
          `${expectedSha}  other-file.apk`,
          "rijal-al-fajr-v1.0.1-vc4.apk"
        ),
      /filename mismatch/
    );

    const existingRelease = {
      targetCommitish: "1111111111111111111111111111111111111111",
      assets: [
        { name: "rijal-al-fajr-v1.0.1-vc4.apk" },
        { name: "rijal-al-fajr-v1.0.1-vc4.apk.sha256" },
      ],
    };

    assert.equal(
      manifestMod.verifyExistingReleaseMetadata(existingRelease, {
        expectedCommitSha: "1111111111111111111111111111111111111111",
        expectedApkFilename: "rijal-al-fajr-v1.0.1-vc4.apk",
      }),
      true
    );

    assert.throws(
      () =>
        manifestMod.verifyExistingReleaseMetadata(existingRelease, {
          expectedCommitSha: "2222222222222222222222222222222222222222",
          expectedApkFilename: "rijal-al-fajr-v1.0.1-vc4.apk",
        }),
      /does not match current commit/
    );

    assert.throws(
      () =>
        manifestMod.verifyExistingReleaseMetadata(
          {
            targetCommitish: "1111111111111111111111111111111111111111",
            assets: [{ name: "rijal-al-fajr-v1.0.1-vc4.apk" }],
          },
          {
            expectedCommitSha: "1111111111111111111111111111111111111111",
            expectedApkFilename: "rijal-al-fajr-v1.0.1-vc4.apk",
          }
        ),
      /missing expected checksum asset/
    );

    const expectedManifest = makeSampleManifest();
    assert.equal(
      manifestMod.verifyPublishedManifestMatches(
        { ...expectedManifest },
        expectedManifest
      ).versionCode,
      4
    );

    for (const [field, override] of [
      ["versionCode", { versionCode: 3 }],
      ["version", { version: "1.0.0" }],
      [
        "apkUrl",
        {
          apkUrl:
            "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/android-vc3/rijal-al-fajr-v1.0.0-vc3.apk",
        },
      ],
      ["sha256", { sha256: "f".repeat(64) }],
    ]) {
      assert.throws(
        () =>
          manifestMod.verifyPublishedManifestMatches(
            makeSampleManifest(override),
            expectedManifest
          ),
        new RegExp(field)
      );
    }
  });
});
