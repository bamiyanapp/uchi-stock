import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import DemoHome from "./DemoHome";
import { UserContext, type UserContextValue } from "../contexts/UserContext";

// Header・StockList自体の表示は各テストで確認済みのため、ここでは
// デモ画面の導線（ログイン状態による遷移先の切り替え）だけを固定する。
vi.mock("./Header", () => ({ default: () => null }));
vi.mock("./StockList", () => ({
  default: ({ isDemo, onLogin }: { isDemo?: boolean; onLogin?: () => void }) => (
    <div>
      <div>{isDemo ? "デモ用在庫一覧" : "在庫一覧"}</div>
      <button onClick={onLogin}>一覧のログイン</button>
    </div>
  ),
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const context = (over: Partial<UserContextValue> = {}): UserContextValue => ({
  userId: "test-user",
  setUserId: vi.fn(),
  user: null,
  getIdToken: vi.fn().mockResolvedValue(null),
  login: vi.fn().mockResolvedValue(null),
  logout: vi.fn(),
  loading: false,
  ...over,
});

const renderDemo = (value: UserContextValue) =>
  render(
    <UserContext.Provider value={value}>
      <DemoHome />
    </UserContext.Provider>
  );

describe("DemoHome デモ画面の導線 (#925)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("デモである旨とデモ用在庫一覧を表示する", () => {
    renderDemo(context());
    expect(screen.getByRole("heading", { name: "デモモード" })).toBeInTheDocument();
    expect(screen.getByText(/在庫の更新や品目の追加はできません/)).toBeInTheDocument();
    expect(screen.getByText("デモ用在庫一覧")).toBeInTheDocument();
  });

  it("ログイン済みなら再ログインせず自分の在庫画面へ遷移する", () => {
    const login = vi.fn();
    renderDemo(context({ userId: "user-1", login }));
    fireEvent.click(screen.getByRole("button", { name: "ログインして開始" }));
    expect(login).not.toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith("/user-1");
  });

  it("未ログインならログイン後に取得したuidの画面へ置換遷移する", async () => {
    const login = vi.fn().mockResolvedValue({ uid: "user-2" });
    renderDemo(context({ login }));
    fireEvent.click(screen.getByRole("button", { name: "ログインして開始" }));
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith("/user-2", { replace: true });
    });
  });

  it("在庫一覧のログイン案内からも、ログインして自分の画面へ遷移する (#730)", async () => {
    const login = vi.fn().mockResolvedValue({ uid: "user-3" });
    renderDemo(context({ login }));
    fireEvent.click(screen.getByRole("button", { name: "一覧のログイン" }));
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith("/user-3", { replace: true });
    });
  });

  it("ログインが失敗・中断したら遷移しない", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const login = vi.fn().mockRejectedValue(new Error("popup closed"));
    renderDemo(context({ userId: "pending", login }));
    fireEvent.click(screen.getByRole("button", { name: "ログインして開始" }));
    await waitFor(() => {
      expect(consoleError).toHaveBeenCalled();
    });
    expect(navigateMock).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("使い方ボタンでユーザーガイドへ遷移する", () => {
    renderDemo(context());
    fireEvent.click(screen.getByRole("button", { name: "使い方を見る" }));
    expect(navigateMock).toHaveBeenCalledWith("/guide");
  });
});
