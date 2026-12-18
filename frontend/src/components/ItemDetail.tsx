import React, { useState, useEffect, useCallback } from "react";
import { useParams, Link, useLocation } from "react-router-dom";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { ArrowLeft, Edit } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import Header from "./Header";
import NotFound from "./NotFound";
import ItemEstimateCard from "./ItemEstimateCard";
import ItemHistoryTable from "./ItemHistoryTable";
import StockAmount from "./StockAmount";
import type { Item, HistoryEntry, Estimate } from "../types";
import { appendUserIdQuery } from "../utils";
import { useApi, ApiError } from "../api";
import { toUserMessage } from "../errorMessages";


const ItemDetail = () => {
  const { itemId } = useParams();
  const location = useLocation();
  const queryParams = new URLSearchParams(location.search);
  const targetUserId = queryParams.get("userId");

  const [item, setItem] = useState<Item | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 品目名・単位の編集（issue #729）
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editUnit, setEditUnit] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const { userId } = useUser();
  const apiFetch = useApi();

  const homePath = userId && userId !== 'test-user' && userId !== 'pending' ? `/${userId}` : "/";

  // 履歴のデータ取得は「パスへGETし、失敗時はログを
  // 出してnullを返す」という同一の形のため共通化する（issue #633、
  // sonarjs/cognitive-complexityの上限対応で元のfetchDataから抽出）
  const fetchFromApi = useCallback(async (path: string, errorLabel: string) => {
    try {
      return await apiFetch(path, { targetUserId });
    } catch (error) {
      console.error(`Error fetching ${errorLabel}:`, error);
      return null;
    }
  }, [apiFetch, targetUserId]);

  const fetchData = useCallback(async () => {
    if (userId === 'pending') return;

    setLoadError(null);
    try {
      // 1品目だけを取得する。estimateも同梱される（issue #725）
      const itemData = await apiFetch<Item>(`/items/${itemId}`, { targetUserId });
      setItem(itemData ?? null);
      setEstimate(itemData?.estimate ?? null);
    } catch (error) {
      // 404は従来どおり「見つからない」表示へ。取得失敗を
      // 「削除済み」と表示しない（issue #724）
      if (error instanceof ApiError && error.status === 404) {
        setItem(null);
        return;
      }
      console.error("Error fetching item:", error);
      setLoadError(toUserMessage(error));
      return;
    }

    const historyData = await fetchFromApi(`/items/${itemId}/history`, "history");
    setHistory(Array.isArray(historyData) ? historyData : []);
  }, [itemId, userId, fetchFromApi, apiFetch, targetUserId]);

  useEffect(() => {
    const initialFetch = async () => {
      setLoading(true);
      await fetchData();
      setLoading(false);
    };

    initialFetch();
  }, [fetchData]);

  // 履歴データに当時の在庫数を付与する
  const historyWithStockLevel = React.useMemo(() => {
    if (!item || !history) return [];

    let current = item.currentStock;
    return history.map((h) => {
      const quantity = Number(h.quantity) || 0;
      // 在庫数直接修正（issue #729）: その時点の在庫はnewStock、
      // それより前はnewStock−差分から遡る
      if (h.type === "update" && typeof h.newStock === "number") {
        const stockLevelAtThatTime = h.newStock;
        current = h.newStock - quantity;
        return { ...h, stockLevel: stockLevelAtThatTime };
      }
      const stockLevelAtThatTime = current;
      if (h.type === "consumption") {
        current += quantity;
      } else if (h.type === "purchase") {
        current -= quantity;
      }
      return { ...h, stockLevel: stockLevelAtThatTime };
    });
  }, [item, history]);

  const chartData = React.useMemo(() => {
    if (!item || !historyWithStockLevel) return [];

    const trend = [
      {
        date: "現在",
        stock: estimate?.predictedStock !== undefined ? estimate.predictedStock : item.currentStock,
        displayDate: new Date().toLocaleDateString(),
      },
    ];

    historyWithStockLevel.forEach((h) => {
      trend.push({
        date: new Date(h.date).toLocaleDateString(),
        stock: h.stockLevel,
        displayDate: new Date(h.date).toLocaleDateString(),
      });
    });

    return trend.reverse();
  }, [item, historyWithStockLevel, estimate]);

  const saveEdit = async () => {
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await apiFetch<Item>(`/items/${itemId}`, {
        method: "PUT",
        targetUserId,
        body: { name: editName, unit: editUnit },
      });
      setItem((current) => (current ? { ...current, ...updated } : updated));
      setEditing(false);
    } catch (error) {
      console.error("Error updating item:", error);
      setEditError(toUserMessage(error));
    } finally {
      setSavingEdit(false);
    }
  };

  if (userId === 'pending' || loading) {
    return (
      <div className="container py-5 text-center">
        <div className="spinner-border text-primary" role="status">
          <span className="visually-hidden">読み込み中...</span>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="container py-5">
        <div className="alert alert-danger" role="alert">{loadError}</div>
        <Link to={homePath} className="btn btn-outline-secondary">在庫一覧へ戻る</Link>
      </div>
    );
  }

  if (!item) {
    return <NotFound message="指定された品目が見つかりませんでした。既に削除された可能性があります。" />;
  }

  return (
    <>
      <Header />
      <div className="container py-5">
        <div className="header-spacer mb-4"></div>
        <div className="mb-4">
          <Link to={homePath} className="btn btn-link p-0 text-decoration-none d-inline-flex align-items-center">
            <ArrowLeft size={20} className="me-1" /> 在庫一覧へ戻る
          </Link>
        </div>

        <header className="mb-5">
          <div className="row align-items-center g-3">
            <div className="col-md-6">
              <h1 data-testid="item-name" className="display-5 fw-bold mb-2">{item.name}</h1>
              <div className="d-flex align-items-baseline flex-wrap">
                <StockAmount
                  currentStock={item.currentStock}
                  predictedStock={estimate?.predictedStock}
                  unit={item.unit}
                  valueClassName="display-6"
                />
              </div>
            </div>
            <div className="col-md-6">
              <div className="d-flex gap-2 justify-content-md-end">
                <Link
                  to={appendUserIdQuery(`/item/${itemId}/update`, targetUserId)}
                  className="btn btn-primary d-inline-flex align-items-center px-4 py-2"
                >
                  <Edit size={20} className="me-2" /> 在庫を更新する
                </Link>
                <button
                  className="btn btn-outline-secondary d-inline-flex align-items-center px-4 py-2"
                  onClick={() => {
                    setEditName(item.name);
                    setEditUnit(item.unit);
                    setEditing(true);
                  }}
                >
                  品目を編集
                </button>
              </div>
            </div>
          </div>
        </header>

        {editing && (
          <div className="card shadow-sm border-0 mb-4">
            <div className="card-body">
              <h2 className="h5 card-title mb-3">品目を編集</h2>
              {editError && <div className="alert alert-danger" role="alert">{editError}</div>}
              <div className="row g-3">
                <div className="col-md-6">
                  <label htmlFor="edit-item-name" className="form-label">品目名</label>
                  <input
                    id="edit-item-name"
                    className="form-control"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    maxLength={100}
                  />
                </div>
                <div className="col-md-3">
                  <label htmlFor="edit-item-unit" className="form-label">単位</label>
                  <input
                    id="edit-item-unit"
                    className="form-control"
                    value={editUnit}
                    onChange={(e) => setEditUnit(e.target.value)}
                    maxLength={20}
                  />
                </div>
                <div className="col-md-3 d-flex align-items-end gap-2">
                  <button className="btn btn-primary" onClick={saveEdit} disabled={savingEdit}>
                    保存する
                  </button>
                  <button className="btn btn-outline-secondary" onClick={() => setEditing(false)}>
                    やめる
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="row g-4">
          <div className="col-md-4">
            <ItemEstimateCard estimate={estimate} unit={item.unit} />
          </div>

          <div className="col-md-8">
            <div className="card h-100 shadow-sm border-0">
              <div className="card-body">
                <h2 className="h5 card-title mb-4">在庫数推移</h2>
                <div style={{ width: "100%", height: 300 }}>
                  <ResponsiveContainer>
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="displayDate" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Line
                        type="stepAfter"
                        dataKey="stock"
                        name="在庫数"
                        stroke="#0d6efd"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                        activeDot={{ r: 8 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>

          <div className="col-12">
            <ItemHistoryTable history={historyWithStockLevel} unit={item.unit} />
          </div>
        </div>
      </div>
    </>
  );
};

export default ItemDetail;
