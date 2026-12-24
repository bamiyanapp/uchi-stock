import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import StockItemCard from "./StockItemCard";
import type { Item } from "../types";

// StockListから分離された品目カード（#633）に直接テストが無かったため、
// 在庫割合の色分け境界・枯渇までの日数・家族表示時のリンク・
// 削除の確認手順を固定する（#925）。
const selectedDate = new Date("2026-12-19T12:00:00");

const item = (overrides: Partial<Item> = {}): Item => ({
  itemId: "item-1",
  name: "牛乳",
  unit: "本",
  currentStock: 2,
  updatedAt: "2026-12-19T09:00:00",
  estimate: null,
  ...overrides,
});

const renderCard = (props: Partial<Parameters<typeof StockItemCard>[0]> = {}) =>
  render(
    <MemoryRouter>
      <StockItemCard
        item={item()}
        selectedDate={selectedDate}
        linkUserId={null}
        {...props}
      />
    </MemoryRouter>
  );

describe("StockItemCard 在庫割合の色分け", () => {
  it.each([
    { percentage: 20, className: "bg-danger" },
    { percentage: 21, className: "bg-warning" },
    { percentage: 50, className: "bg-warning" },
    { percentage: 51, className: "bg-success" },
  ])("在庫残り$percentage%は$classNameで表示する", ({ percentage, className }) => {
    renderCard({ item: item({ estimate: { stockPercentage: percentage } }) });

    expect(screen.getByText(`在庫残り ${percentage}%`)).toHaveClass(className);
  });

  it("割合が無ければ、在庫0は「在庫なし」、在庫ありは「在庫割合不明」と予測不可の案内", () => {
    const { rerender } = renderCard({ item: item({ currentStock: 0 }) });
    expect(screen.getByText("在庫なし")).toHaveClass("bg-danger");

    rerender(
      <MemoryRouter>
        <StockItemCard item={item()} selectedDate={selectedDate} linkUserId={null} />
      </MemoryRouter>
    );
    expect(screen.getByText("在庫割合不明")).toHaveClass("bg-secondary");
    expect(screen.getByText("履歴が少ないため、まだ予測できません")).toBeInTheDocument();
  });
});

describe("StockItemCard 枯渇予測とリンク", () => {
  it("消費データが無く予測日が返らなければ、予測できない旨を表示する（issue #732）", () => {
    renderCard({
      item: item({
        estimate: {
          estimatedDepletionDate: null,
          dailyConsumption: 0,
          message: "No consumption data available",
        },
      }),
    });

    expect(screen.getByText("履歴が少ないため、まだ予測できません")).toBeInTheDocument();
    expect(screen.queryByText(/あと約/)).not.toBeInTheDocument();
  });

  it("枯渇予測日があれば残り日数を表示し、家族表示中はリンクへuserIdを付ける", () => {
    renderCard({
      item: item({
        estimate: { stockPercentage: 30, estimatedDepletionDate: "2026-12-21T12:00:00" },
      }),
      linkUserId: "family-1",
    });

    expect(screen.getByText(/あと約/)).toHaveTextContent("2");
    expect(screen.getByRole("link", { name: /在庫を更新する/ })).toHaveAttribute(
      "href",
      "/item/item-1/update?userId=family-1"
    );
    expect(screen.getByRole("link", { name: /詳細・履歴/ })).toHaveAttribute(
      "href",
      "/item/item-1?userId=family-1"
    );
  });

  it("本人の在庫表示中はリンクへuserIdを付けない", () => {
    renderCard();

    expect(screen.getByRole("link", { name: /在庫を更新する/ })).toHaveAttribute(
      "href",
      "/item/item-1/update"
    );
  });
});

describe("StockItemCard 削除の確認手順", () => {
  it("削除ボタンは確認を挟み、「やめる」で戻り、「削除する」で品目idを渡す", () => {
    const onDelete = vi.fn();
    renderCard({ onDelete });

    fireEvent.click(screen.getByRole("button", { name: "牛乳を削除" }));
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    expect(screen.getByRole("button", { name: "牛乳を削除" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "牛乳を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    expect(onDelete).toHaveBeenCalledWith("item-1");
  });

  it("家族の在庫表示中（onDelete無し）は削除ボタンを出さない", () => {
    renderCard({ linkUserId: "family-1" });

    expect(screen.queryByRole("button", { name: "牛乳を削除" })).not.toBeInTheDocument();
  });
});
