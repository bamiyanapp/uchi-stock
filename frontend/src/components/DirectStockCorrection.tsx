import { useState } from "react";

interface DirectStockCorrectionProps {
  unit: string;
  onSave: (value: number) => Promise<void>;
}

// 在庫数の直接修正（棚卸し。issue #729）。消費・購入の記録とは別に、
// 数え直した実際の在庫数へ合わせるための折りたたみ欄。
export default function DirectStockCorrection({ unit, onSave }: DirectStockCorrectionProps) {
  const [directStock, setDirectStock] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const value = Number(directStock);
    if (directStock === "" || Number.isNaN(value) || value < 0) {
      setError("実際の在庫数を0以上の数で入力してください。");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(value);
    } catch {
      // エラー表示は呼び出し側（フォーム上部）で行う
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="card shadow-sm border-0 mt-4">
      <summary className="card-body fw-bold">在庫数を直接修正する</summary>
      <div className="card-body pt-0">
        <p className="text-muted small">
          数え直した結果に合わせます。消費ペースの計算には含まれません。
        </p>
        {error && <div className="alert alert-danger" role="alert">{error}</div>}
        <label htmlFor="direct-stock-input" className="form-label fw-bold">
          実際の在庫数 ({unit})
        </label>
        <input
          id="direct-stock-input"
          type="number"
          className="form-control mb-3"
          value={directStock}
          onChange={(e) => setDirectStock(e.target.value)}
          min="0"
          step="any"
        />
        <button className="btn btn-outline-primary" onClick={save} disabled={saving}>
          直接修正を保存する
        </button>
      </div>
    </details>
  );
}
