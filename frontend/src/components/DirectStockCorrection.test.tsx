import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import DirectStockCorrection from "./DirectStockCorrection";

// 在庫数の直接修正（棚卸し、#729）の入力検証と保存の単体テスト（#925）。

const input = () => screen.getByLabelText(/実際の在庫数/);
const saveButton = () => screen.getByRole("button", { name: "直接修正を保存する" });

describe("DirectStockCorrection", () => {
  it("単位付きの入力欄と、消費ペースに含めない旨を表示する", () => {
    render(<DirectStockCorrection unit="ロール" onSave={vi.fn()} />);
    expect(screen.getByText("実際の在庫数 (ロール)")).toBeInTheDocument();
    expect(screen.getByText(/消費ペースの計算には含まれません/)).toBeInTheDocument();
  });

  it("未入力・負の値では保存せず、入力エラーを表示する", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<DirectStockCorrection unit="個" onSave={onSave} />);
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("実際の在庫数を0以上100000以下の数で入力してください。");
    fireEvent.change(input(), { target: { value: "-1" } });
    fireEvent.click(saveButton());
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("0以上の数（小数・0を含む）を数値で保存する", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<DirectStockCorrection unit="個" onSave={onSave} />);
    fireEvent.change(input(), { target: { value: "2.5" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(2.5));
    fireEvent.change(input(), { target: { value: "0" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(0));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("保存中はボタンを無効化し、保存失敗でも自前のエラーは出さない", async () => {
    let rejectSave: (reason: Error) => void = () => {};
    const onSave = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );
    render(<DirectStockCorrection unit="個" onSave={onSave} />);
    fireEvent.change(input(), { target: { value: "3" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());
    rejectSave(new Error("保存失敗"));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    // エラー表示は呼び出し側（フォーム上部）の担当
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("無限大・上限超過では保存せず、入力エラーを表示する", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<DirectStockCorrection unit="個" onSave={onSave} />);
    fireEvent.change(input(), { target: { value: "1e999" } });
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "実際の在庫数を0以上100000以下の数で入力してください。",
    );
    fireEvent.change(input(), { target: { value: "100001" } });
    fireEvent.click(saveButton());
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });
});
