import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import FamilySwitcher from "./FamilySwitcher";

describe("FamilySwitcher", () => {
  it("ボタン群が見出しと関連付き、選択状態がaria-pressedで伝わる", () => {
    render(
      <FamilySwitcher
        families={[{ userId: "family-1", displayName: "家族" }]}
        selectedUserId="family-1"
        ownUserId="own-1"
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByRole("group", { name: "表示する在庫を選択" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "自分の在庫" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "家族 の在庫" })).toHaveAttribute("aria-pressed", "true");
  });
});
