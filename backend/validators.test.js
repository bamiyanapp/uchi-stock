import { describe, it, expect } from "vitest";
import {
  validateQuantity,
  validateCurrentStock,
  validateName,
  validateUnit,
  validateMemo,
  validateDate,
  validateInvitationToken,
} from "./validators";

describe("validators (issue #718)", () => {
  it("quantityは0より大きく100000以下の数値だけを受け付ける", () => {
    expect(validateQuantity(1)).toBe(1);
    expect(validateQuantity(100000)).toBe(100000);
    for (const bad of ["5", 0, -1, 100001, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      expect(() => validateQuantity(bad)).toThrowError(expect.objectContaining({ statusCode: 400 }));
    }
  });

  it("currentStockは0以上100000以下の数値だけを受け付ける", () => {
    expect(validateCurrentStock(0)).toBe(0);
    for (const bad of ["0", -1, 100001]) {
      expect(() => validateCurrentStock(bad)).toThrowError(expect.objectContaining({ statusCode: 400 }));
    }
  });

  it("name・unitは前後空白を除いて長さを検証する", () => {
    expect(validateName("  テント  ")).toBe("テント");
    expect(validateUnit(" 個 ")).toBe("個");
    expect(() => validateName("   ")).toThrow();
    expect(() => validateName("あ".repeat(101))).toThrow();
    expect(() => validateUnit("あ".repeat(21))).toThrow();
    expect(() => validateName(123)).toThrow();
  });

  it("memoは省略可で200文字まで", () => {
    expect(validateMemo(undefined)).toBeUndefined();
    expect(validateMemo("あ".repeat(200))).toHaveLength(200);
    expect(() => validateMemo("あ".repeat(201))).toThrow();
    expect(() => validateMemo(123)).toThrow();
  });

  it("dateは正規化し、不正・遠い未来を拒否する", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    expect(validateDate(undefined, now)).toBeUndefined();
    expect(validateDate("2026-12-16", now)).toBe("2026-12-16T00:00:00.000Z");
    expect(() => validateDate("not-a-date", now)).toThrow();
    expect(() => validateDate("2026-12-19T00:00:01Z", now)).toThrow();
    expect(() => validateDate(123, now)).toThrow();
  });

  it("invitationTokenは1〜100文字の文字列だけを受け付ける", () => {
    expect(validateInvitationToken("token")).toBe("token");
    for (const bad of ["", "a".repeat(101), 123, undefined]) {
      expect(() => validateInvitationToken(bad)).toThrow();
    }
  });
});
