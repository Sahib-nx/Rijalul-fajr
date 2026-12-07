import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const cloudinary = require("cloudinary");

const ROOT_DIR = path.resolve(import.meta.dirname, "..");

function loadTsModule(relPath, customMocks = {}) {
  const fullPath = path.join(ROOT_DIR, relPath);
  const source = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier in customMocks) return customMocks[specifier];
    if (specifier === "server-only") return {};
    if (specifier === "cloudinary") return cloudinary;
    if (specifier.startsWith("@/")) {
      const subPath = path.join("src", `${specifier.slice(2)}.ts`);
      return loadTsModule(subPath, customMocks);
    }
    return require(specifier);
  };

  const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`;
  const fn = vm.runInThisContext(wrapped, { filename: fullPath });
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

describe("Cloudinary curated cover signing & route configuration", () => {
  it("signs curated event covers using asset_folder (dynamic folder mode) without double-prefixing public_id", () => {
    const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
    const prevKey = process.env.CLOUDINARY_API_KEY;
    const prevSecret = process.env.CLOUDINARY_API_SECRET;
    process.env.CLOUDINARY_CLOUD_NAME = "testcloud";
    process.env.CLOUDINARY_API_KEY = "123456789012345";
    process.env.CLOUDINARY_API_SECRET = "test_api_secret_value_only";

    try {
      const clientMod = loadTsModule("src/lib/media/cloudinary-client.ts");
      const expectedPublicId =
        "rijal-al-fajr/events/11111111-1111-4111-8111-111111111111";
      const expectedFolder = "rijal-al-fajr/events";

      const signed = clientMod.signCuratedEventCoverUpload({
        intentId: "22222222-2222-4222-8222-222222222222",
        uploaderId: "33333333-3333-4333-8333-333333333333",
        expectedPublicId,
        expectedFolder,
        timestamp: 1796096000,
      });

      assert.equal(signed.params.public_id, expectedPublicId);
      assert.equal(signed.params.asset_folder, expectedFolder);
      assert.equal("folder" in signed.params, false);
      assert.equal(signed.params.overwrite, "false");
      assert.equal(signed.params.type, "upload");

      const expectedSig = cloudinary.v2.utils.api_sign_request(
        {
          asset_folder: expectedFolder,
          context: signed.params.context,
          overwrite: "false",
          public_id: expectedPublicId,
          timestamp: 1796096000,
          transformation: signed.params.transformation,
          type: "upload",
        },
        process.env.CLOUDINARY_API_SECRET
      );
      assert.equal(signed.signature, expectedSig);
      assert.ok(
        !JSON.stringify(signed).includes(process.env.CLOUDINARY_API_SECRET)
      );

      const responseSig = cloudinary.v2.utils.api_sign_request(
        { public_id: expectedPublicId, version: 999 },
        process.env.CLOUDINARY_API_SECRET
      );
      assert.equal(
        clientMod.verifyCloudinaryUploadSignature({
          publicId: expectedPublicId,
          version: 999,
          signature: responseSig,
        }),
        true
      );
      assert.equal(
        clientMod.verifyCloudinaryUploadSignature({
          publicId: `${expectedFolder}/${expectedPublicId}`,
          version: 999,
          signature: responseSig,
        }),
        false
      );
    } finally {
      if (prevCloud === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
      else process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
      if (prevKey === undefined) delete process.env.CLOUDINARY_API_KEY;
      else process.env.CLOUDINARY_API_KEY = prevKey;
      if (prevSecret === undefined) delete process.env.CLOUDINARY_API_SECRET;
      else process.env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });

  it("exports maxDuration = 60 on long-running media and moderation API routes", () => {
    const routes = [
      "src/app/api/media/upload/route.ts",
      "src/app/api/media/sign-upload/route.ts",
      "src/app/api/media/confirm-upload/route.ts",
      "src/app/api/admin/curated-upload/route.ts",
      "src/app/api/mobile/admin/posts/[postId]/moderate/route.ts",
      "src/app/api/posts/[postId]/route.ts",
      "src/app/api/mobile/admin/events/route.ts",
      "src/app/api/mobile/admin/events/[eventId]/route.ts",
    ];

    for (const relRoute of routes) {
      const content = fs.readFileSync(path.join(ROOT_DIR, relRoute), "utf8");
      assert.match(
        content,
        /export const maxDuration\s*=\s*60\s*;/,
        `${relRoute} must export maxDuration = 60`
      );
    }
  });
});
