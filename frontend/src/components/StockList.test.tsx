import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { BrowserRouter } from "react-router-dom";
import StockList from "./StockList";
import { UserContext, type UserContextValue } from "../contexts/UserContext";

// issue #719: Homeが常にpropUserIdを渡しても家族一覧が取得され、
// 切替ボタンが表示されて家族の在庫へ切り替えられること。
const fetchMock = vi.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

const context = (userId: string): UserContextValue => ({
  userId,
  setUserId: vi.fn(),
  user: { username: "me" } as unknown as UserContextValue["user"],
  getIdToken: vi.fn().mockResolvedValue("test-token"),
  login: vi.fn(),
  logout: vi.fn(),
  loading: false,
});

const renderList = (userId = "me", isDemo = false) =>
  render(
    <UserContext.Provider value={context(userId)}>
      <BrowserRouter>
        <StockList userId={userId} isDemo={isDemo} selectedDate={new Date()} />
      </BrowserRouter>
    </UserContext.Provider>
  );

const itemsCalls = () =>
  fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("/items?") || u.endsWith("/items"));

describe("StockList 家族切替 (issue #719)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/families")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([{ userId: "family-1", displayName: "家族A" }]),
        });
      }
      if (url.includes("/estimate")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });
  });

  it("propUserIdがあっても家族一覧を取得し切替ボタンを表示する", async () => {
    renderList();
    expect(await screen.findByText("家族A の在庫")).toBeInTheDocument();
    expect(screen.getByText("自分の在庫")).toBeInTheDocument();
  });

  it("家族を選ぶと?userId=家族IDで品目を再取得し、自分の在庫で戻る", async () => {
    renderList();
    fireEvent.click(await screen.findByText("家族A の在庫"));
    await waitFor(() => {
      expect(itemsCalls().some((u) => u.includes("userId=family-1"))).toBe(true);
    });
    fireEvent.click(screen.getByText("自分の在庫"));
    await waitFor(() => {
      const calls = itemsCalls();
      expect(calls[calls.length - 1]).toContain("userId=me");
    });
  });

  it("家族の在庫を表示中は削除ボタンが無く、自分の在庫ではある (issue #720)", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/families")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([{ userId: "family-1", displayName: "家族A" }]),
        });
      }
      if (url.includes("/estimate")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve([{
          itemId: "item-1", name: "トイレットペーパー", unit: "ロール",
          currentStock: 3, updatedAt: new Date().toISOString(),
        }]),
      });
    });
    renderList();
    expect(await screen.findByLabelText("トイレットペーパーを削除")).toBeInTheDocument();
    fireEvent.click(await screen.findByText("家族A の在庫"));
    await waitFor(() => {
      expect(screen.queryByLabelText("トイレットペーパーを削除")).not.toBeInTheDocument();
    });
    expect(screen.getByText("トイレットペーパー")).toBeInTheDocument();
  });

  it("デモ・ゲストでは家族一覧APIを呼ばない", async () => {
    renderList("test-user", true);
    await waitFor(() => expect(itemsCalls().length).toBeGreaterThan(0));
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/families"))).toBe(false);
  });
});

describe("StockList エラー表示 (issue #724)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("一覧取得が失敗したら空状態ではなくエラーと再読み込みを表示し、押すと再取得する", async () => {
    let itemsAttempts = 0;
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/families")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes("/estimate")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      }
      itemsAttempts += 1;
      if (itemsAttempts === 1) {
        return Promise.resolve({
          ok: false, status: 500,
          json: () => Promise.resolve({ message: "Internal Server Error" }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });
    renderList();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "サーバーでエラーが発生しました。時間をおいてもう一度お試しください。"
    );
    expect(screen.queryByText(/まだ品目がありません/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(await screen.findByText(/まだ品目がありません/)).toBeInTheDocument();
  });

  it("削除は2段階確認を経てAPIが呼ばれる", async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes("/families")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes("/estimate")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      }
      if (init?.method === "DELETE") {
        return Promise.resolve({ ok: true, status: 204, json: () => Promise.resolve({}) });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve([{
          itemId: "item-1", name: "洗剤", unit: "本",
          currentStock: 2, updatedAt: new Date().toISOString(),
        }]),
      });
    });
    renderList();
    fireEvent.click(await screen.findByLabelText("洗剤を削除"));
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "DELETE")).toBe(true);
    });
  });
});

