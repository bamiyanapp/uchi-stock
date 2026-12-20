import { History as HistoryIcon } from "lucide-react";
import type { HistoryEntry } from "../types";

type HistoryRow = HistoryEntry & { stockLevel: number };

const TYPE_LABELS: Record<HistoryEntry["type"], { label: string; badgeClass: string }> = {
  creation: { label: "登録", badgeClass: "bg-secondary" },
  purchase: { label: "購入", badgeClass: "bg-success" },
  consumption: { label: "消費", badgeClass: "bg-warning text-dark" },
  update: { label: "修正", badgeClass: "bg-info text-dark" },
};

interface ItemHistoryTableProps {
  history: HistoryRow[];
  unit: string;
}

// ItemDetail.tsxから分離（issue #633）。componentのcomplexity上限（15）
// 対応で、履歴テーブル部分を独立したコンポーネントへ抽出した
export default function ItemHistoryTable({ history, unit }: ItemHistoryTableProps) {
  return (
    <div className="card shadow-sm border-0">
      <div className="card-body">
        <h2 className="h5 card-title mb-4 d-flex align-items-center">
          <HistoryIcon size={20} className="me-2 text-primary" />
          履歴詳細
        </h2>
        <div className="table-responsive">
          <table className="table table-hover">
            <thead className="table-light">
              <tr>
                <th>日付</th>
                <th>種別</th>
                <th>数量</th>
                <th>残量</th>
                <th>メモ</th>
              </tr>
            </thead>
            <tbody>
              {history.length > 0 ? (
                history.map((h) => {
                  // API側で種別が増えた場合や日付が壊れている場合でも、
                  // 履歴画面全体が落ちないよう表示側で受け止める（issue #925）
                  const typeInfo = TYPE_LABELS[h.type] ?? { label: "不明", badgeClass: "bg-secondary" };
                  const date = new Date(h.date);
                  return (
                  <tr key={h.historyId}>
                    <td>{Number.isNaN(date.getTime()) ? "-" : date.toLocaleString()}</td>
                    <td>
                      <span className={`badge ${typeInfo.badgeClass}`}>
                        {typeInfo.label}
                      </span>
                    </td>
                    <td>{h.type === "creation" ? "-" : `${h.quantity} ${unit}`}</td>
                    <td className="fw-bold">
                      {h.stockLevel} {unit}
                    </td>
                    <td className="text-muted">{h.memo || "-"}</td>
                  </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} className="text-center py-4 text-muted">
                    履歴がありません
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
