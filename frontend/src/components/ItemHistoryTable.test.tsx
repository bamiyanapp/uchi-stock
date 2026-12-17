import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import ItemHistoryTable from "./ItemHistoryTable";
import type { HistoryEntry } from "../types";

function row(type: HistoryEntry["type"], quantity: number, stockLevel: number) {
  return {
    historyId: `${type}-1`,
    type,
    quantity,
    stockLevel,
    date: "2026-01-01T00:00:00Z",
    memo: "",
  };
}

describe("ItemHistoryTable", () => {
  it("履歴の種別ごとに表示を分ける（issue #732）", () => {
    render(
      <ItemHistoryTable
        unit="個"
        history={[
          row("creation", 0, 10),
          row("purchase", 10, 10),
          row("consumption", 2, 8),
          row("update", 8, 8),
        ]}
      />
    );
    expect(screen.getByText("登録")).toHaveClass("bg-secondary");
    expect(screen.getByText("購入")).toHaveClass("bg-success");
    expect(screen.getByText("消費")).toHaveClass("bg-warning");
    expect(screen.getByText("修正")).toHaveClass("bg-info");
    // 登録の数量欄は「-」
    expect(screen.getAllByText("-").length).toBeGreaterThan(0);
    expect(screen.queryByText("0 個")).not.toBeInTheDocument();
  });
});
