import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import InviteAccept from "./InviteAccept";
import { UserContext, type UserContextValue } from "../contexts/UserContext";

vi.mock("./Header", () => ({ default: () => <div /> }));

const fetchMock = vi.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

const context = (userId: string): UserContextValue => ({
  userId,
  setUserId: vi.fn(),
  user: null,
  getIdToken: vi.fn().mockResolvedValue("token"),
  login: vi.fn(),
  logout: vi.fn(),
  loading: false,
});

const page = (userId: string) => (
  <UserContext.Provider value={context(userId)}>
    <MemoryRouter initialEntries={["/invite/token-1"]}>
      <Routes>
        <Route path="/invite/:token" element={<InviteAccept />} />
        <Route path="/:userId" element={<div>ホーム画面</div>} />
      </Routes>
    </MemoryRouter>
  </UserContext.Provider>
);

const renderPage = (userId = "me") => render(page(userId));

const okJson = (data: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(data),
});

describe("InviteAccept 受諾前の確認 (issue #727)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("画面を開いただけでは受諾APIを呼ばず、招待者を表示する", async () => {
    fetchMock.mockResolvedValue(
      okJson({
        inviterDisplayName: "家族A",
        inviterPhotoURL: null,
        isOwnInvitation: false,
        expiresAt: 1790000000,
      })
    );
    renderPage();
    expect(
      await screen.findByText("家族Aさんから家族共有の招待が届いています")
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/invitations/token-1");
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
  });

  it("承認ボタンを押したときだけ受諾APIを呼ぶ", async () => {
    fetchMock
      .mockResolvedValueOnce(
        okJson({
          inviterDisplayName: "家族A",
          inviterPhotoURL: null,
          isOwnInvitation: false,
          expiresAt: 1790000000,
        })
      )
      .mockResolvedValueOnce(okJson({ message: "Family registration successful" }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "承認する" }));
    await waitFor(() => expect(screen.getByText("ホーム画面")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("/invitations/accept");
    expect(fetchMock.mock.calls[1][1].method).toBe("POST");
  });

  it("キャンセルでは何も送らずホームへ戻る", async () => {
    fetchMock.mockResolvedValue(
      okJson({
        inviterDisplayName: "家族A",
        inviterPhotoURL: null,
        isOwnInvitation: false,
        expiresAt: 1790000000,
      })
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "キャンセル" }));
    await waitFor(() => expect(screen.getByText("ホーム画面")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("自分の招待では承認ボタンを出さない", async () => {
    fetchMock.mockResolvedValue(
      okJson({
        inviterDisplayName: "自分",
        inviterPhotoURL: null,
        isOwnInvitation: true,
        expiresAt: 1790000000,
      })
    );
    renderPage();
    expect(await screen.findByText(/自分が発行した招待です/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "承認する" })).not.toBeInTheDocument();
  });

  it("画面を離れると招待の確認を中断する (issue #739)", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    unmount();
    expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);
  });

  it("確認中にログアウトしたら、読み込み中のままにせずログイン案内を出す (issue #739)", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const { rerender } = renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    rerender(page("test-user"));
    expect(
      await screen.findByRole("button", { name: "Googleでログインして確認する" })
    ).toBeInTheDocument();
  });

  it("無効・期限切れの招待はその旨を表示する", async () => {
    fetchMock.mockResolvedValue(okJson({ message: "Invitation not found or expired" }, 404));
    renderPage();
    expect(
      await screen.findByText("この招待は無効か、有効期限が切れています")
    ).toBeInTheDocument();
  });

  // issue #724: サーバーの内部メッセージを画面へ出さない
  it("受諾の失敗ではサーバーのmessageを出さず、状態に応じた案内を表示する", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock
      .mockResolvedValueOnce(
        okJson({
          inviterDisplayName: "家族A",
          inviterPhotoURL: null,
          isOwnInvitation: false,
          expiresAt: 1790000000,
        })
      )
      .mockResolvedValueOnce(okJson({ message: "Internal Server Error" }, 500));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "承認する" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "サーバーでエラーが発生しました。時間をおいてもう一度お試しください。"
    );
    expect(screen.queryByText(/Internal Server Error/)).not.toBeInTheDocument();
  });
});
