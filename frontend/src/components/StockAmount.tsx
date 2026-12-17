interface StockAmountProps {
  currentStock: number;
  predictedStock?: number;
  unit: string;
  valueClassName?: string;
}

// 予測値は記録上の在庫数と区別できるよう「予測」ラベルを付け、
// 小数第1位までに丸めて記録上の在庫数を併記する（issue #732）。
export default function StockAmount({
  currentStock,
  predictedStock,
  unit,
  valueClassName = "display-6 fw-bold",
}: StockAmountProps) {
  const isPrediction = predictedStock !== undefined && predictedStock !== currentStock;
  const displayValue = isPrediction ? predictedStock.toFixed(1) : currentStock;

  return (
    <>
      {isPrediction && <span className="badge bg-info text-dark me-2">予測</span>}
      <span className={valueClassName}>{displayValue}</span>
      <span className="text-muted ms-2">{unit}</span>
      {isPrediction && (
        <span className="text-muted small ms-2">
          記録上は {currentStock} {unit}
        </span>
      )}
    </>
  );
}
