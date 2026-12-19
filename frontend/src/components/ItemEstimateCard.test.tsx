import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import ItemEstimateCard from "./ItemEstimateCard";

// 在庫推定カード（issue #925の品質強化）。推定できる場合と
// データ不足の場合の表示分岐を固定する。
describe("ItemEstimateCard Component", () => {
  it("推定がある場合は在庫切れ予想日と1日あたりの平均消費量を表示する", () => {
    render(
      <ItemEstimateCard
        estimate={{ estimatedDepletionDate: "2026-12-25T00:00:00.000Z", dailyConsumption: 2.5 }}
        unit="個"
      />
    );
    expect(screen.getByRole("heading", { name: /在庫推定/ })).toBeInTheDocument();
    expect(screen.getByText("在庫切れ予想日")).toBeInTheDocument();
    expect(
      screen.getByText(new Date("2026-12-25T00:00:00.000Z").toLocaleDateString())
    ).toBeInTheDocument();
    expect(screen.getByText(/2\.5 個 \/ 日/)).toBeInTheDocument();
    expect(screen.queryByText(/推定できません/)).not.toBeInTheDocument();
  });

  it("推定がnullの場合はデータ不足の案内を表示する", () => {
    render(<ItemEstimateCard estimate={null} unit="個" />);
    expect(screen.getByText("データが不足しているため推定できません。")).toBeInTheDocument();
    expect(screen.queryByText("在庫切れ予想日")).not.toBeInTheDocument();
  });

  it("予想日が無い推定ではデータ不足の案内を表示する", () => {
    render(<ItemEstimateCard estimate={{ dailyConsumption: 1 }} unit="本" />);
    expect(screen.getByText("データが不足しているため推定できません。")).toBeInTheDocument();
    expect(screen.queryByText(/本 \/ 日/)).not.toBeInTheDocument();
  });
});
