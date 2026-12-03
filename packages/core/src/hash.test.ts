import { describe, expect, it } from "vitest";
import { mediaFingerprintSha256, sha256Utf8 } from "./hash.js";

describe("hashing", () => {
  it("hashes UTF-8 body", () => {
    const h = sha256Utf8("café 🎉");
    expect(h).toMatch(/^[a-f0-9]{64}$/);
    expect(sha256Utf8("café 🎉")).toBe(h);
  });

  it("fingerprints media in stable order", () => {
    const a = mediaFingerprintSha256(["bbb", "aaa"]);
    const b = mediaFingerprintSha256(["aaa", "bbb"]);
    expect(a).toBe(b);
  });
});