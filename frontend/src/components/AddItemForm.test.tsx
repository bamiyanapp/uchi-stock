import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import AddItemForm from "./AddItemForm";

// 新しい品目の登録フォーム（issue #925の品質強化）。
// ラベルと入力欄の対応、文字数上限、送信中の二重送信防止を固定する。
describe("AddItemForm Component", () => {
  const renderForm = (overrides: Partial<Parameters<typeof AddItemForm>[0]> = {}) => {
    const props = {
      newItemName: "",
      setNewItemName: vi.fn(),
      newItemUnit: "",
      setNewItemUnit: vi.fn(),
      isSubmitting: false,
      onSubmit: vi.fn((e: React.FormEvent<HTMLFormElement>) => e.preventDefault()),
      ...overrides,
    };
    render(<AddItemForm {...props} />);
    return props;
  };

  it("品目名・単位のラベル付き入力欄を表示し、必須・文字数上限を持つ", () => {
    renderForm({ newItemName: "トイレットペーパー", newItemUnit: "ロール" });
    const name = screen.getByLabelText("品目名");
    const unit = screen.getByLabelText("単位");
    expect(name).toHaveValue("トイレットペーパー");
    expect(unit).toHaveValue("ロール");
    expect(name).toBeRequired();
    expect(unit).toBeRequired();
    expect(name.getAttribute("maxlength")).toBe("100");
    expect(unit.getAttribute("maxlength")).toBe("20");
  });

  it("入力のたびに呼び出し側のstate更新へ値を渡す", () => {
    const props = renderForm();
    fireEvent.change(screen.getByLabelText("品目名"), { target: { value: "洗剤" } });
    fireEvent.change(screen.getByLabelText("単位"), { target: { value: "袋" } });
    expect(props.setNewItemName).toHaveBeenCalledWith("洗剤");
    expect(props.setNewItemUnit).toHaveBeenCalledWith("袋");
  });

  it("登録ボタンでフォーム送信を呼び出し側へ渡す", () => {
    const props = renderForm({ newItemName: "洗剤", newItemUnit: "袋" });
    fireEvent.click(screen.getByRole("button", { name: "登録する" }));
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });

  it("送信中はボタンを無効化し、文言の代わりにスピナーを出す", () => {
    renderForm({ isSubmitting: true });
    // 文言が消えてもボタンの名前が空にならない（issue #741）
    const button = screen.getByRole("button", { name: "登録中..." });
    expect(button).toBeDisabled();
    expect(screen.queryByText("登録する")).not.toBeInTheDocument();
    expect(button.querySelector(".spinner-border")).not.toBeNull();
  });
});
