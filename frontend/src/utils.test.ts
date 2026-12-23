import { describe, it, expect } from "vitest";
import { appendUserIdQuery } from "./utils";

// userIdクエリ付与の共通ヘルパー（issue #925の品質強化）。
describe("appendUserIdQuery", () => {
  it("userIdがあれば?userId=...を付与する", () => {
    expect(appendUserIdQuery("/api/items", "user-123")).toBe("/api/items?userId=user-123");
  });

  it("userIdの特殊文字を符号化し、既存クエリには&でつなぐ", () => {
    expect(appendUserIdQuery("/api/items", "a&b#c")).toBe("/api/items?userId=a%26b%23c");
    expect(appendUserIdQuery("/api/items?sort=asc", "user-123")).toBe(
      "/api/items?sort=asc&userId=user-123",
    );
  });

  it("userIdがnull・undefined・空文字ならパスをそのまま返す", () => {
    expect(appendUserIdQuery("/api/items", null)).toBe("/api/items");
    expect(appendUserIdQuery("/api/items", undefined)).toBe("/api/items");
    expect(appendUserIdQuery("/api/items", "")).toBe("/api/items");
  });
});
