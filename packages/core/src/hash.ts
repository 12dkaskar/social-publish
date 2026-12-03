import { createHash } from "node:crypto";

export function sha256Utf8(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function mediaFingerprintSha256(mediaSha256List: string[]): string {
  const sorted = [...mediaSha256List].sort();
  return sha256Utf8(sorted.join(","));
}

export function previewExcerpt(text: string, max = 280): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}