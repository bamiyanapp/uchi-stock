import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { BrowserRouter, MemoryRouter } from "react-router-dom";
import Top from "./Top";
import { UserContext, type UserContextValue } from "../contexts/UserContext";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe("Top Component", () => {
  const renderTop = (userContextValue: Partial<UserContextValue>) => {
    return render(
      <UserContext.Provider value={userContextValue as UserContextValue}>
        <BrowserRouter>
          <Top />
        </BrowserRouter>
      </UserContext.Provider>
    );
  };

  beforeEach(() => {
    mockNavigate.mockClear();
    vi.clearAllMocks();
  });

  it("does not redirect when userId is test-user", async () => {
    const contextValue = {
      userId: "test-user",
      login: vi.fn(),
      loading: false,
    };
    renderTop(contextValue);

    // リダイレクトされないことを確認
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText("利用開始")).toBeInTheDocument();
  });

  it("ログイン済みなら自動で在庫一覧へ遷移する（issue #733）", async () => {
    renderTop({ userId: "real-user-uid-123", login: vi.fn(), loading: false });
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/real-user-uid-123", { replace: true });
    });
  });

  it("/?lp=1 ではログイン済みでも遷移しない", async () => {
    render(
      <UserContext.Provider
        value={{ userId: "real-user-uid-123", login: vi.fn(), loading: false } as unknown as UserContextValue}
      >
        <MemoryRouter initialEntries={["/?lp=1"]}>
          <Top />
        </MemoryRouter>
      </UserContext.Provider>
    );
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText("利用開始")).toBeInTheDocument();
  });

  it("認証確認中は遷移しない", async () => {
    renderTop({ userId: "real-user-uid-123", login: vi.fn(), loading: true });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("redirects after clicking start button when already logged in", async () => {
    const contextValue = {
      userId: "real-user-uid-123",
      login: vi.fn(),
      loading: false,
    };
    renderTop(contextValue);
    mockNavigate.mockClear();

    const startButton = screen.getByText("利用開始");
    fireEvent.click(startButton);

    expect(mockNavigate).toHaveBeenCalledWith("/real-user-uid-123");
  });

  it("redirects after successful login when clicking start button", async () => {
    const loginMock = vi.fn().mockResolvedValue({ uid: "new-real-user-uid" });

    renderTop({
      userId: "test-user",
      login: loginMock,
      loading: false,
    });

    const startButton = screen.getByText("利用開始");
    await fireEvent.click(startButton);

    expect(loginMock).toHaveBeenCalled();

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/new-real-user-uid", { replace: true });
    });
  });
});
