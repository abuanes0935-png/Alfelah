import { describe, expect, it } from "vitest";
import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword
} from "../src/crypto.js";

describe("authentication cryptography primitives", () => {
  it("hashes passwords with unique salts and verifies the correct password", async () => {
    const first = await hashPassword("Correct horse battery staple 42!");
    const second = await hashPassword("Correct horse battery staple 42!");
    expect(first).not.toBe(second);
    expect(await verifyPassword("Correct horse battery staple 42!", first)).toBe(true);
    expect(await verifyPassword("incorrect password", first)).toBe(false);
  });

  it("rejects weak passwords at hash time", async () => {
    await expect(hashPassword("short")).rejects.toThrow();
  });

  it("creates high-entropy opaque session tokens and stores only their digest", () => {
    const token = createSessionToken();
    expect(token).toHaveLength(43);
    expect(hashSessionToken(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashSessionToken(token)).not.toBe(token);
    expect(createSessionToken()).not.toBe(token);
  });

  it("rejects malformed password hash encodings", async () => {
    expect(await verifyPassword("anything", "not-a-valid-hash")).toBe(false);
  });
});
