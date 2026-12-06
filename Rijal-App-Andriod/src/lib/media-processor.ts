import { MEDIA_QUOTAS } from "@/lib/constants";

export interface ProcessedMobileImage {
  id: string;
  originalName: string;
  mainUri: string;
  thumbUri: string;
  sha256: string;
  thumbSha256: string;
  width: number;
  height: number;
  mainBytes: number;
  thumbBytes: number;
}

const MAX_DIMENSION = 1600;
const THUMB_DIMENSION = 480;

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

function bufferToHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

// Pure-JS SHA-256 (FIPS 180-4) fallback when ExpoCrypto native module is unavailable
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256HexPure(data: Uint8Array): string {
  const len = data.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return bufferToHex(out);
}

const BASE64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triple >> 18) & 0x3f];
    out += BASE64_CHARS[(triple >> 12) & 0x3f];
    out += i + 1 < len ? BASE64_CHARS[(triple >> 6) & 0x3f] : "=";
    out += i + 2 < len ? BASE64_CHARS[triple & 0x3f] : "=";
  }
  return out;
}

export async function readUriBase64(uri: string): Promise<string> {
  const buf = await readUriArrayBuffer(uri);
  return bytesToBase64(new Uint8Array(buf));
}

async function readUriArrayBuffer(uri: string): Promise<ArrayBuffer> {
  try {
    const { File } = await import("expo-file-system");
    const file = new File(uri);
    return await file.arrayBuffer();
  } catch {
    const resp = await fetch(uri);
    return await resp.arrayBuffer();
  }
}

async function computeFileSha256AndSize(
  uri: string
): Promise<{ sha256: string; byteLength: number }> {
  const buf = await readUriArrayBuffer(uri);
  const bytes = new Uint8Array(buf);

  try {
    const Crypto = await import("expo-crypto");
    const digestBuf = await Crypto.digest(
      Crypto.CryptoDigestAlgorithm.SHA256,
      bytes
    );
    return {
      sha256: bufferToHex(digestBuf),
      byteLength: buf.byteLength,
    };
  } catch {
    return {
      sha256: sha256HexPure(bytes),
      byteLength: buf.byteLength,
    };
  }
}

function computeScaledDimensions(
  srcWidth: number | undefined,
  srcHeight: number | undefined,
  maxEdge: number
): { width: number } | { height: number } | null {
  if (!srcWidth || !srcHeight) {
    return { width: maxEdge };
  }
  if (Math.max(srcWidth, srcHeight) <= maxEdge) {
    return null;
  }
  if (srcWidth >= srcHeight) {
    return { width: maxEdge };
  }
  return { height: maxEdge };
}

async function renderWebPVariant(params: {
  uri: string;
  srcWidth?: number;
  srcHeight?: number;
  maxEdge: number;
  quality: number;
}) {
  const mod = await import("expo-image-manipulator");
  const { ImageManipulator, manipulateAsync, SaveFormat } = mod;
  const resizeTarget = computeScaledDimensions(
    params.srcWidth,
    params.srcHeight,
    params.maxEdge
  );

  if (typeof ImageManipulator?.manipulate === "function") {
    const ctx = ImageManipulator.manipulate(params.uri);
    if (resizeTarget) {
      ctx.resize(resizeTarget);
    }
    const ref = await ctx.renderAsync();
    const result = await ref.saveAsync({
      format: SaveFormat.WEBP,
      compress: params.quality,
    });
    ref.release?.();
    ctx.release?.();
    return result;
  }

  return manipulateAsync(
    params.uri,
    resizeTarget ? [{ resize: resizeTarget }] : [],
    { format: SaveFormat.WEBP, compress: params.quality }
  );
}

export async function processPickedImageForUpload(asset: {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  width?: number;
  height?: number;
  type?: string | null;
}): Promise<ProcessedMobileImage> {
  if (asset.type === "video" || asset.mimeType?.startsWith("video/")) {
    throw new Error(
      "Videos are not permitted. Only JPEG, PNG, and WebP photographs are allowed."
    );
  }

  if (
    asset.mimeType &&
    !ALLOWED_MIME_TYPES.has(asset.mimeType.toLowerCase())
  ) {
    throw new Error(
      "Unsupported file format. Only JPEG, PNG, and WebP images are permitted."
    );
  }

  if (asset.fileSize && asset.fileSize > MEDIA_QUOTAS.MAX_FILE_BYTES) {
    throw new Error("Selected photograph exceeds the 5 MB maximum upload limit.");
  }

  const [mainResult, thumbResult] = await Promise.all([
    renderWebPVariant({
      uri: asset.uri,
      srcWidth: asset.width,
      srcHeight: asset.height,
      maxEdge: MAX_DIMENSION,
      quality: 0.82,
    }),
    renderWebPVariant({
      uri: asset.uri,
      srcWidth: asset.width,
      srcHeight: asset.height,
      maxEdge: THUMB_DIMENSION,
      quality: 0.78,
    }),
  ]);

  const [mainMeta, thumbMeta] = await Promise.all([
    computeFileSha256AndSize(mainResult.uri),
    computeFileSha256AndSize(thumbResult.uri),
  ]);

  if (
    mainMeta.byteLength <= 0 ||
    thumbMeta.byteLength <= 0 ||
    mainMeta.byteLength > MEDIA_QUOTAS.MAX_FILE_BYTES ||
    thumbMeta.byteLength > MEDIA_QUOTAS.MAX_FILE_BYTES
  ) {
    throw new Error(
      "Compressed photograph exceeds the 5 MB per-upload limit."
    );
  }

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    originalName: asset.fileName ?? "photograph.webp",
    mainUri: mainResult.uri,
    thumbUri: thumbResult.uri,
    sha256: mainMeta.sha256,
    thumbSha256: thumbMeta.sha256,
    width: mainResult.width,
    height: mainResult.height,
    mainBytes: mainMeta.byteLength,
    thumbBytes: thumbMeta.byteLength,
  };
}
