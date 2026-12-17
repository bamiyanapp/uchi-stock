import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import StockAmount from "./StockAmount";

describe("StockAmount", () => {
  it("予測値が記録上と異なる場合は予測ラベル・丸め・記録上の併記をする", () => {
    render(<StockAmount currentStock={5} predictedStock={3.27} unit="ロール" />);
    expect(screen.getByText("予測")).toBeInTheDocument();
    expect(screen.getByText("3.3")).toBeInTheDocument();
    expect(screen.getByText("記録上は 5 ロール")).toBeInTheDocument();
  });

  it("予測値が記録上と同じ場合はラベルを付けない", () => {
    render(<StockAmount currentStock={5} predictedStock={5} unit="ロール" />);
    expect(screen.queryByText("予測")).not.toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
  });

  it("予測値が無い場合は記録上の在庫数を表示する", () => {
    render(<StockAmount currentStock={5} unit="ロール" />);
    expect(screen.queryByText("予測")).not.toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
  });
});
