import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PROJECT_ROOT = path.resolve(import.meta.dirname, "..");

const MOCK_MODULES = {
  "react-native": `
    export const Platform = globalThis.__TEST_MOCKS__.platform;
    export const Linking = {
      canOpenURL(url) {
        return globalThis.__TEST_MOCKS__.linking.canOpenURL(url);
      },
      openURL(url) {
        return globalThis.__TEST_MOCKS__.linking.openURL(url);
      },
    };
  `,
  "expo-application": `
    export let applicationId = globalThis.__TEST_MOCKS__.application.applicationId;
    export let nativeApplicationVersion = globalThis.__TEST_MOCKS__.application.nativeApplicationVersion;
    export let nativeBuildVersion = globalThis.__TEST_MOCKS__.application.nativeBuildVersion;
    globalThis.__TEST_MOCKS__.__syncApplication = () => {
      applicationId = globalThis.__TEST_MOCKS__.application.applicationId;
      nativeApplicationVersion = globalThis.__TEST_MOCKS__.application.nativeApplicationVersion;
      nativeBuildVersion = globalThis.__TEST_MOCKS__.application.nativeBuildVersion;
    };
  `,
  "expo-secure-store": `
    export async function getItemAsync(key) {
      return globalThis.__TEST_MOCKS__.secureStore.getItemAsync(key);
    }
    export async function setItemAsync(key, value) {
      return globalThis.__TEST_MOCKS__.secureStore.setItemAsync(key, value);
    }
    export async function deleteItemAsync(key) {
      return globalThis.__TEST_MOCKS__.secureStore.deleteItemAsync(key);
    }
  `,
  "expo-file-system": `
    function joinFileUri(parts) {
      if (parts.length === 1 && typeof parts[0] === "string") {
        return parts[0];
      }
      const rawParts = parts.map((p) => (typeof p === "string" ? p : p.uri));
      return rawParts
        .map((part, idx) => (idx === 0 ? part.replace(/\\/+$/, "") : part.replace(/^\\/+|\\/+$/g, "")))
        .filter(Boolean)
        .join("/");
    }
    export const Paths = {
      get cache() {
        return globalThis.__TEST_MOCKS__.fileSystem.cacheDir;
      },
    };
    export class File {
      constructor(...parts) {
        this.uri = joinFileUri(parts);
      }
      get exists() {
        return globalThis.__TEST_MOCKS__.fileSystem.exists(this.uri);
      }
      get size() {
        return globalThis.__TEST_MOCKS__.fileSystem.size(this.uri);
      }
      delete() {
        return globalThis.__TEST_MOCKS__.fileSystem.delete(this.uri);
      }
      async digest(algo) {
        return globalThis.__TEST_MOCKS__.fileSystem.digest(this.uri, algo);
      }
      async arrayBuffer() {
        return globalThis.__TEST_MOCKS__.readFileArrayBuffer(this.uri);
      }
      static createDownloadTask(url, destination, options) {
        return globalThis.__TEST_MOCKS__.fileSystem.createDownloadTask(url, destination, options);
      }
      static async canPreview(file, options) {
        return globalThis.__TEST_MOCKS__.fileSystem.canPreview(file, options);
      }
      static async preview(file, options) {
        return globalThis.__TEST_MOCKS__.fileSystem.preview(file, options);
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
