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
  idToken: "test-token",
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

  it("デモ・ゲストでは家族一覧APIを呼ばない", async () => {
    renderList("test-user", true);
    await waitFor(() => expect(itemsCalls().length).toBeGreaterThan(0));
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/families"))).toBe(false);
  });
});
