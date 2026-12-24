import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiFetch, ApiError, API_BASE_URL, type ApiAuth } from "./api";

const fetchMock = vi.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

const okJson = (data: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(data),
});

const loggedInAuth = (): ApiAuth => ({
  userId: "user-1",
  getIdToken: vi.fn().mockResolvedValue("token-1"),
});

describe("apiFetch (issue #716)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("デモではx-user-id: test-userのみを付け、トークンを取得しない", async () => {
    fetchMock.mockResolvedValue(okJson([]));
    const auth = loggedInAuth();
    await apiFetch(auth, "/items", { demo: true });
    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/items`,
      expect.objectContaining({ headers: { "x-user-id": "test-user" } })
    );
    expect(auth.getIdToken).not.toHaveBeenCalled();
  });

  it("ゲスト（test-user）でもx-user-idのみを付ける", async () => {
    fetchMock.mockResolvedValue(okJson([]));
    const auth: ApiAuth = { userId: "test-user", getIdToken: vi.fn() };
    await apiFetch(auth, "/items");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "x-user-id": "test-user" });
    expect(auth.getIdToken).not.toHaveBeenCalled();
  });

  it("ログイン済みではリクエストのたびにトークンを取得して付ける", async () => {
    fetchMock.mockResolvedValue(okJson([]));
    const auth = loggedInAuth();
    await apiFetch(auth, "/items", { targetUserId: "family-1", query: { date: "2026-12-18" } });
    expect(auth.getIdToken).toHaveBeenCalledWith(false);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${API_BASE_URL}/items?userId=family-1&date=2026-12-18`
    );
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      "x-user-id": "user-1",
      Authorization: "Bearer token-1",
    });
  });

  it("401ではトークンを強制更新して1回だけ再試行する", async () => {
    fetchMock
      .mockResolvedValueOnce(okJson({ message: "Invalid Token" }, 401))
      .mockResolvedValueOnce(okJson({ ok: true }));
    const auth: ApiAuth = {
      userId: "user-1",
      getIdToken: vi.fn().mockResolvedValueOnce("old").mockResolvedValueOnce("new"),
    };
    await expect(apiFetch(auth, "/items")).resolves.toEqual({ ok: true });
    expect(auth.getIdToken).toHaveBeenNthCalledWith(1, false);
    expect(auth.getIdToken).toHaveBeenNthCalledWith(2, true);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer new");
  });

  it("再試行後も401ならApiErrorを投げる", async () => {
    fetchMock.mockResolvedValue(okJson({ message: "Invalid Token" }, 401));
    const auth = loggedInAuth();
    await expect(apiFetch(auth, "/items")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      message: "Invalid Token",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("2xx以外はmessageとdetailを持つApiErrorへ変換する", async () => {
    fetchMock.mockResolvedValue(okJson({ message: "bad", detail: "why" }, 400));
    await expect(apiFetch(loggedInAuth(), "/items", { method: "POST", body: {} })).rejects.toEqual(
      new ApiError(400, "bad", "why")
    );
    expect(fetchMock.mock.calls[0][1].headers["Content-Type"]).toBe("application/json");
    expect(fetchMock.mock.calls[0][1].body).toBe("{}");
  });

  it("ネットワーク失敗はstatus 0のApiErrorへ変換する", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(apiFetch(loggedInAuth(), "/items")).rejects.toMatchObject({
      status: 0,
      message: "offline",
    });
  });

  it("signalをfetchへ渡し、画面側から取得を中断できる (issue #739)", async () => {
    fetchMock.mockResolvedValue(okJson([]));
    const controller = new AbortController();
    await apiFetch(loggedInAuth(), "/items", { signal: controller.signal });
    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it("204はundefinedを返す", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204, json: () => Promise.reject(new Error()) });
    await expect(
      apiFetch(loggedInAuth(), "/items/1", { method: "DELETE" })
    ).resolves.toBeUndefined();
  });
});
