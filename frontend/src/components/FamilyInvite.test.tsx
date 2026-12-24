import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import FamilyInvite from "./FamilyInvite";
import { UserContext, type UserContextValue } from "../contexts/UserContext";

describe("FamilyInvite", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("未ログイン時はログイン案内を表示し、APIを呼ばない（issue #733）", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <UserContext.Provider
        value={
          {
            userId: "test-user",
            user: null,
            login: vi.fn(),
            logout: vi.fn(),
            loading: false,
            getIdToken: vi.fn().mockResolvedValue("token"),
          } as unknown as UserContextValue
        }
      >
        <MemoryRouter>
          <FamilyInvite />
        </MemoryRouter>
      </UserContext.Provider>
    );
    expect(screen.getByText("家族の招待・管理にはログインが必要です。")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("共有解除は2段階確認を経てDELETEが呼ばれ、一覧が再取得される (issue #728)", async () => {
    let removed = false;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes("/families/") && init?.method === "DELETE") {
        removed = true;
        return Promise.resolve({ ok: true, status: 204, json: () => Promise.resolve({}) });
      }
      if (url.includes("/families")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(
            removed ? [] : [{ userId: "family-1", displayName: "家族A", email: "a@example.com", photoURL: null }]
          ),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <UserContext.Provider
        value={
          {
            userId: "me",
            user: null,
            login: vi.fn(),
            logout: vi.fn(),
            loading: false,
            getIdToken: vi.fn().mockResolvedValue("token"),
          } as unknown as UserContextValue
        }
      >
        <MemoryRouter>
          <FamilyInvite />
        </MemoryRouter>
      </UserContext.Provider>
    );
    fireEvent.click(await screen.findByRole("button", { name: "共有を解除" }));
    expect(screen.getByText(/家族Aさんとの共有を解除します/)).toBeInTheDocument();
    // 確認前はDELETEが呼ばれていない
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "解除する" }));
    await waitFor(() => {
      expect(screen.getByText("まだ家族は登録されていません。")).toBeInTheDocument();
    });
    const deleteCall = fetchMock.mock.calls.find(
      (c) => (c[1] as RequestInit | undefined)?.method === "DELETE"
    );
    expect(String(deleteCall?.[0])).toContain("/families/family-1");
  });

  it("画面を離れると家族一覧の取得を中断する (issue #739)", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(
      <UserContext.Provider
        value={
          {
            userId: "me",
            user: null,
            login: vi.fn(),
            logout: vi.fn(),
            loading: false,
            getIdToken: vi.fn().mockResolvedValue("token"),
          } as unknown as UserContextValue
        }
      >
        <MemoryRouter>
          <FamilyInvite />
        </MemoryRouter>
      </UserContext.Provider>
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    unmount();
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});
