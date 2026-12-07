import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PROJECT_ROOT = path.resolve(import.meta.dirname, "..");

const MOCK_MODULES = {
  "react-native": `
    export const Platform = globalThis.__TEST_MOCKS__.platform;
  `,
  "expo-file-system": `
    export class File {
      constructor(uri) {
        this.uri = uri;
      }
      async arrayBuffer() {
        return globalThis.__TEST_MOCKS__.readFileArrayBuffer(this.uri);
      }
    }
  `,
  "expo-crypto": `
    export const CryptoDigestAlgorithm = { SHA256: "SHA-256" };
    export async function digest(algo, data) {
      return globalThis.__TEST_MOCKS__.digest(algo, data);
    }
  `,
  "expo-image-manipulator": `
    export const SaveFormat = { WEBP: "webp", JPEG: "jpeg", PNG: "png" };
    export const ImageManipulator = {
      manipulate(uri) {
        let resizeSpec = null;
        return {
          resize(target) {
            resizeSpec = target;
          },
          async renderAsync() {
            return {
              async saveAsync(opts) {
                return globalThis.__TEST_MOCKS__.manipulate(uri, resizeSpec, opts);
              },
              release() {},
            };
          },
          release() {},
        };
      },
    };
    export async function manipulateAsync(uri, actions, opts) {
      return globalThis.__TEST_MOCKS__.manipulate(uri, actions, opts);
    }
  `,
  "@/lib/supabase": `
    export const supabase = globalThis.__TEST_MOCKS__.supabase;
  `,
};

export async function resolve(specifier, context, nextResolve) {
  if (Object.hasOwn(MOCK_MODULES, specifier)) {
    return {
      url: `mock://${encodeURIComponent(specifier)}`,
      shortCircuit: true,
    };
  }

  if (specifier.startsWith("@/")) {
    const rel = specifier.slice(2);
    const basePath = path.join(PROJECT_ROOT, "src", rel);
    const candidates = [
      basePath,
      `${basePath}.ts`,
      `${basePath}.tsx`,
      path.join(basePath, "index.ts"),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return {
          url: pathToFileURL(candidate).href,
          shortCircuit: true,
        };
      }
    }
  }

  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith("mock://")) {
    const key = decodeURIComponent(url.slice("mock://".length));
    return {
      format: "module",
      source: MOCK_MODULES[key],
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
