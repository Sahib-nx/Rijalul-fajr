"use client";

export interface ProcessedUploadImage {
  id: string;
  originalName: string;
  mainBlob: Blob;
  thumbBlob: Blob;
  sha256: string;
  thumbSha256: string;
  previewUrl: string;
  width: number;
  height: number;
  originalSize: number;
  compressedSize: number;
}

async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest !== "function") {
    return "";
  }
  const buf = await blob.arrayBuffer();
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const ALLOWED_INPUT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_DIMENSION = 1600;
const THUMB_DIMENSION = 480;

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Could not decode "${file.name}" as a valid image.`));
    };
    img.src = objectUrl;
  });
}

function renderResizedWebP(
  img: HTMLImageElement,
  maxEdge: number,
  quality: number
): Promise<{ blob: Blob; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      reject(new Error("Canvas 2D context is unavailable."));
      return;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, width, height);

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("WebP compression failed in this browser."));
          return;
        }
        resolve({ blob, width, height });
      },
      "image/webp",
      quality
    );
  });
}

export async function processImageForUpload(
  file: File
): Promise<ProcessedUploadImage> {
  if (!ALLOWED_INPUT_TYPES.has(file.type)) {
    throw new Error(
      `Unsupported file "${file.name}". Only JPEG, PNG, and WebP images are permitted (videos are not allowed).`
    );
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error(
      `"${file.name}" exceeds the 5 MB maximum upload limit.`
    );
  }

  const img = await loadImageElement(file);
  const [main, thumb] = await Promise.all([
    renderResizedWebP(img, MAX_DIMENSION, 0.82),
    renderResizedWebP(img, THUMB_DIMENSION, 0.78),
  ]);

  if (main.blob.size > MAX_INPUT_BYTES) {
    throw new Error(
      `"${file.name}" remains larger than 5 MB after compression.`
    );
  }

  const [sha256, thumbSha256] = await Promise.all([
    computeBlobSha256Hex(main.blob),
    computeBlobSha256Hex(thumb.blob),
  ]);

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    originalName: file.name,
    mainBlob: main.blob,
    thumbBlob: thumb.blob,
    sha256,
    thumbSha256,
    previewUrl: URL.createObjectURL(main.blob),
    width: main.width,
    height: main.height,
    originalSize: file.size,
    compressedSize: main.blob.size + thumb.blob.size,
  };
}

/**
 * Compresses an event cover image client-side to WebP (max 1600px) so curated
 * covers stay lightweight (~100-250 KB) under free-tier storage & egress caps.
 */
export async function processCoverImageForUpload(file: File): Promise<File> {
  if (!ALLOWED_INPUT_TYPES.has(file.type)) {
    throw new Error(
      `Unsupported file "${file.name}". Only JPEG, PNG, and WebP images are permitted.`
    );
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error(`"${file.name}" exceeds the 10 MB maximum upload limit.`);
  }

  const img = await loadImageElement(file);
  const { blob } = await renderResizedWebP(img, MAX_DIMENSION, 0.84);
  const baseName = file.name.replace(/\.[^/.]+$/, "") || "event-cover";
  return new File([blob], `${baseName}.webp`, { type: "image/webp" });
}
