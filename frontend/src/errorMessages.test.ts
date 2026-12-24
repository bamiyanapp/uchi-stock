import { describe, it, expect } from "vitest";
import { ApiError } from "./api";
import { toUserMessage } from "./errorMessages";

// issue #724: 内部メッセージを画面へ出さない
describe("toUserMessage", () => {
  it.each([
    [0, "通信に失敗しました。電波状況を確認して、もう一度お試しください。"],
    [401, "ログインの有効期限が切れました。もう一度ログインしてください。"],
    [403, "この操作を行う権限がありません。"],
    [404, "対象が見つかりませんでした。既に削除された可能性があります。"],
    [409, "他の人が先に更新した可能性があります。最新の状態を確認してください。"],
    [400, "入力内容に問題があります。内容を確認して、もう一度お試しください。"],
    [429, "アクセスが集中しています。少し時間をおいて、もう一度お試しください。"],
    [500, "サーバーでエラーが発生しました。時間をおいてもう一度お試しください。"],
  ])("status %i の文言", (status, message) => {
    expect(toUserMessage(new ApiError(status, "Internal secret detail"))).toBe(message);
    expect(toUserMessage(new ApiError(status, "Internal secret detail"))).not.toContain("secret");
  });

  it("ApiError以外も固定文になる", () => {
    expect(toUserMessage(new Error("boom"))).toBe(
      "サーバーでエラーが発生しました。時間をおいてもう一度お試しください。"
    );
    expect(toUserMessage("boom")).not.toContain("boom");
  });
});
