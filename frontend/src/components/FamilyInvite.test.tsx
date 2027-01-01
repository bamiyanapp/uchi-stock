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

  it("招待URL欄・コピー結果・発行中の状態を読み上げで把握できる (issue #741)", async () => {
    let resolveInvitation: (value: Response) => void = () => {};
    const fetchMock = vi.fn<typeof fetch>((url) =>
      String(url).includes("/invitations")
        ? new Promise((resolve) => { resolveInvitation = resolve; })
        : Promise.resolve({ ok: true, json: () => Promise.resolve([]) } as Response)
    );
    vi.stubGlobal("fetch", fetchMock);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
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
    // ヘッダーを含めても、h1は画面の見出し1つだけである
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("家族を招待・管理");

    fireEvent.click(screen.getByRole("button", { name: "招待URLを発行する" }));
    expect(screen.getByRole("status")).toHaveTextContent("発行中...");
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/invitations"))).toBe(true)
    );
    resolveInvitation({ ok: true, json: () => Promise.resolve({ invitationToken: "token-1" }) } as Response);

    const urlInput = await screen.findByRole("textbox", { name: "招待URL" });
    expect((urlInput as HTMLInputElement).value).toMatch(/invite\/token-1$/);

    // 通知領域はコピー前から存在し、その中の文言だけが変わる
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("button", { name: "コピー" }));
    expect(status).toHaveTextContent("コピーしました！");
    expect(writeText).toHaveBeenCalledWith((urlInput as HTMLInputElement).value);
    vi.unstubAllGlobals();
  });

  // issue #724: サーバーの内部メッセージやfetchの英語例外文を画面へ出さない
  it.each([
    [
      "サーバーエラー",
      () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ message: "Internal Server Error" }) } as Response),
      "サーバーでエラーが発生しました。時間をおいてもう一度お試しください。",
    ],
    [
      "通信失敗",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "通信に失敗しました。電波状況を確認して、もう一度お試しください。",
    ],
  ])("招待URLの発行失敗（%s）は状態に応じた案内を表示する", async (_label, respond, expected) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn<typeof fetch>((url) =>
      String(url).includes("/invitations")
        ? respond()
        : Promise.resolve({ ok: true, json: () => Promise.resolve([]) } as Response)
    );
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
    fireEvent.click(screen.getByRole("button", { name: "招待URLを発行する" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    expect(screen.queryByText(/Internal Server Error|Failed to fetch/)).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
