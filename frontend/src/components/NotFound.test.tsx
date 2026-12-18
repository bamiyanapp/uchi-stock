import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import NotFound from "./NotFound";
import { UserContext, type UserContextValue } from "../contexts/UserContext";

// 404画面（issue #925の品質強化）。戻り先がログイン状態で変わる分岐を固定する。
describe("NotFound Component", () => {
  const renderNotFound = (userId: string, message?: string) =>
    render(
      <UserContext.Provider
        value={{ userId, user: null, loading: false, setUserId: vi.fn(), getIdToken: vi.fn(), login: vi.fn(), logout: vi.fn() } as unknown as UserContextValue}
      >
        <BrowserRouter>
          <NotFound message={message} />
        </BrowserRouter>
      </UserContext.Provider>
    );

  it("既定メッセージと404を表示し、未確定ユーザーはトップへ戻す", () => {
    renderNotFound("pending");
    expect(screen.getByRole("heading", { name: "404" })).toBeInTheDocument();
    expect(screen.getByText("お探しのページまたはアイテムが見つかりませんでした。")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /在庫一覧に戻る/ }).getAttribute("href")).toBe("/");
  });

  it("ログイン済みユーザーは自分の在庫一覧へ戻す", () => {
    renderNotFound("user-123");
    expect(screen.getByRole("link", { name: /在庫一覧に戻る/ }).getAttribute("href")).toBe("/user-123");
  });

  it("テストユーザーはトップへ戻し、指定メッセージを表示する", () => {
    renderNotFound("test-user", "指定された品目が見つかりませんでした。");
    expect(screen.getByText("指定された品目が見つかりませんでした。")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /在庫一覧に戻る/ }).getAttribute("href")).toBe("/");
  });
});
