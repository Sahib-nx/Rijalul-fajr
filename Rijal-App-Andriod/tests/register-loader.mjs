import { register } from "node:module";

// Default test globals so imported modules initialize cleanly before each test customizes them
if (!globalThis.__TEST_MOCKS__) {
  globalThis.__TEST_MOCKS__ = {
    platform: { OS: "android" },
    readFileArrayBuffer: async () => new ArrayBuffer(0),
    digest: async () => {
      throw new Error("Force pure-JS SHA-256 fallback in test unless overridden");
    },
    manipulate: async () => ({ uri: "file:///mock.webp", width: 100, height: 100 }),
    supabase: {
      auth: {
        getSession: async () => ({ data: { session: null } }),
        refreshSession: async () => ({ data: { session: null } }),
      },
      storage: {
        from: () => ({
          uploadToSignedUrl: async () => ({ error: null }),
        }),
      },
    },
  };
}

register("./loader.mjs", import.meta.url);
