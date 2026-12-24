import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import Header from "./Header";
import { UserContext, type UserContextValue } from "../contexts/UserContext";

describe("Header Component", () => {
  const renderHeader = (userContextValue: Partial<UserContextValue> = {}) => {
    return render(
      <UserContext.Provider value={{
        user: null,
        login: vi.fn(),
        logout: vi.fn(),
        loading: false,
        ...userContextValue
      } as UserContextValue}>
        <BrowserRouter>
          <Header />
        </BrowserRouter>
      </UserContext.Provider>
    );
  };

  it("renders the title and links to top page", () => {
    renderHeader();
    const titleLink = screen.getByRole("link", { name: /うちストック/i });
    expect(titleLink).toBeInTheDocument();
    expect(titleLink.getAttribute("href")).toBe("/?lp=1");
  });

  it("displays login button when not logged in", () => {
    renderHeader({ user: null });
    expect(screen.getByText("ログイン")).toBeInTheDocument();
  });

  it("hides logout button and share button until the user menu is opened", () => {
    const user = { displayName: "Test User", photoURL: null, uid: "uid123" } as unknown as UserContextValue['user'];
    renderHeader({ user });
    expect(screen.getByText("Test User")).toBeInTheDocument();
    expect(screen.queryByText("ログアウト")).not.toBeInTheDocument();
    expect(screen.queryByText("アプリを共有")).not.toBeInTheDocument();
  });

  it("displays logout button and share button after opening the user menu", () => {
    const user = { displayName: "Test User", photoURL: null, uid: "uid123" } as unknown as UserContextValue['user'];
    renderHeader({ user });

    fireEvent.click(screen.getByRole("button", { name: "ユーザーメニュー" }));

    expect(screen.getByText("ログアウト")).toBeInTheDocument();
    expect(screen.getByText("アプリを共有")).toBeInTheDocument();
  });

  it("calls logout when the logout button in the menu is clicked", async () => {
    const logout = vi.fn().mockResolvedValue(undefined);
    const user = { displayName: "Test User", photoURL: null, uid: "uid123" } as unknown as UserContextValue['user'];
    renderHeader({ user, logout });

    fireEvent.click(screen.getByRole("button", { name: "ユーザーメニュー" }));
    fireEvent.click(screen.getByText("ログアウト"));

    expect(logout).toHaveBeenCalled();
  });

  it("closes the user menu with the Escape key, but not with other keys", () => {
    const user = { displayName: "Test User", photoURL: null, uid: "uid123" } as unknown as UserContextValue['user'];
    renderHeader({ user });

    fireEvent.click(screen.getByRole("button", { name: "ユーザーメニュー" }));
    expect(screen.getByText("ログアウト")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Enter" });
    expect(screen.getByText("ログアウト")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("ログアウト")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ユーザーメニュー" })).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the user menu when clicking outside it", () => {
    const user = { displayName: "Test User", photoURL: null, uid: "uid123" } as unknown as UserContextValue['user'];
    renderHeader({ user });

    fireEvent.click(screen.getByRole("button", { name: "ユーザーメニュー" }));
    expect(screen.getByText("ログアウト")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByText("ログアウト")).not.toBeInTheDocument();
  });

  it("アプリ名を見出しにせず、各画面のh1と重複させない (issue #741)", () => {
    renderHeader();
    expect(screen.getByRole("link", { name: "うちストック" })).toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("認証確認中のスピナーに読み上げ用の文言がある (issue #741)", () => {
    renderHeader({ loading: true });
    expect(screen.getByRole("status")).toHaveTextContent("読み込み中...");
  });
});
