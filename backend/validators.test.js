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

const expectBadRequest = (fn) =>
  expect(fn).toThrowError(expect.objectContaining({ name: "HttpError", statusCode: 400 }));

describe("validators (issue #718)", () => {
  it("quantityは0より大きく100000以下の数値だけを受け付ける", () => {
    for (const ok of [0.1, 1, 100000]) {
      expect(validateQuantity(ok)).toBe(ok);
    }
    for (const bad of ["5", 0, -1, 100001, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, true, [5]]) {
      expectBadRequest(() => validateQuantity(bad));
    }
  });

  it("currentStockは0以上100000以下の数値だけを受け付ける", () => {
    for (const ok of [0, 0.5, 100000]) {
      expect(validateCurrentStock(ok)).toBe(ok);
    }
    for (const bad of ["0", -0.1, -1, 100001, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, true]) {
      expectBadRequest(() => validateCurrentStock(bad));
    }
  });

  it.each([
    ["name", validateName, 100],
    ["unit", validateUnit, 20],
  ])("%sは前後の空白を除いて1文字から上限までの文字列だけを受け付ける", (_field, validate, max) => {
    expect(validate("a")).toBe("a");
    expect(validate("あ".repeat(max))).toHaveLength(max);
    expect(validate(`  ${"あ".repeat(max)}  `)).toBe("あ".repeat(max));
    for (const bad of ["", "   ", "あ".repeat(max + 1), 123, null, undefined, {}, ["a"]]) {
      expectBadRequest(() => validate(bad));
    }
  });

  it("memoは省略可で200文字までの文字列だけを受け付ける", () => {
    expect(validateMemo(undefined)).toBeUndefined();
    expect(validateMemo("")).toBe("");
    expect(validateMemo("あ".repeat(200))).toHaveLength(200);
    for (const bad of ["あ".repeat(201), 123, {}, ["a"]]) {
      expectBadRequest(() => validateMemo(bad));
    }
  });

  it("dateは省略可で、解釈できる日付をISO形式へ正規化する", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    expect(validateDate(undefined, now)).toBeUndefined();
    expect(validateDate("2026-12-16", now)).toBe("2026-12-16T00:00:00.000Z");
    expect(validateDate("2026-12-17T09:00:00+09:00", now)).toBe("2026-12-17T00:00:00.000Z");
    for (const bad of ["not-a-date", "", 123, {}]) {
      expectBadRequest(() => validateDate(bad, now));
    }
  });

  it("dateは現在時刻より1日以上未来を拒否する（ちょうど1日も拒否）", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    expect(validateDate("2026-12-17T23:59:59.999Z", now)).toBe("2026-12-17T23:59:59.999Z");
    expectBadRequest(() => validateDate("2026-12-18T00:00:00.000Z", now));
    expectBadRequest(() => validateDate("2099-01-01", now));
  });

  it("invitationTokenは1〜100文字の文字列だけを受け付ける", () => {
    expect(validateInvitationToken("a")).toBe("a");
    expect(validateInvitationToken("a".repeat(100))).toHaveLength(100);
    for (const bad of ["", "a".repeat(101), 123, null, undefined, {}]) {
      expectBadRequest(() => validateInvitationToken(bad));
    }
  });
});
