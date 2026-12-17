import { render, screen } from "@testing-library/react";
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
});
