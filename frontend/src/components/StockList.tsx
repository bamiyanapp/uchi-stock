import { useState, useEffect, useCallback, type ChangeEvent, type FormEvent } from "react";
import { Clock, Plus, X } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import StockItemCard from "./StockItemCard";
import AddItemForm from "./AddItemForm";
import FamilySwitcher from "./FamilySwitcher";
import type { Item, FamilyMember } from "../types";
import { useApi } from "../api";
import { toUserMessage } from "../errorMessages";

interface StockListProps {
  userId?: string;
  isDemo?: boolean;
  onDateChange?: (date: Date) => void;
  selectedDate: Date;
}

function StockList({
  userId: propUserId,
  isDemo = false,
  onDateChange,
  selectedDate
}: StockListProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [families, setFamilies] = useState<FamilyMember[]>([]);
  // 選択中の在庫は導出値にする（propからstateへの同期をやめる。issue #719）
  const [selectedOverride, setSelectedOverride] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [newItemName, setNewItemName] = useState("");
  const [newItemUnit, setNewItemUnit] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  // 取得失敗を空状態と区別する（issue #724）
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  
  const { userId } = useUser();
  const apiFetch = useApi();
  const selectedUserId = selectedOverride ?? propUserId ?? (userId !== 'pending' ? userId : null);

  const isAuthPending = !isDemo && userId === 'pending';

  const fetchFamilies = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await apiFetch<FamilyMember[]>("/families", { demo: isDemo, signal });
      if (signal.aborted) return;
      setFamilies(data);
    } catch (err) {
      if (signal.aborted) return;
      console.error("Failed to fetch families", err);
    }
  }, [apiFetch, isDemo]);

  useEffect(() => {
    // 家族一覧はpropUserIdの有無と無関係に取得する。Homeは常にpropUserIdを
    // 渡すため、旧条件では一度も取得されず切替UIが表示されなかった（issue #719）。
    // デモ・ゲスト・認証確定前は呼ばない。
    if (isDemo || !userId || userId === 'pending' || userId === 'test-user') return;

    const controller = new AbortController();
    const initialFetch = async () => {
      await fetchFamilies(controller.signal);
    };

    initialFetch();
    return () => controller.abort();
  }, [isDemo, userId, fetchFamilies]);

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('sv-SE');
  };

  const handleDateChangeInternal = (e: ChangeEvent<HTMLInputElement>) => {
    const [year, month, day] = e.target.value.split('-').map(Number);
    if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
      const newDate = new Date(year, month - 1, day);
      if (onDateChange) {
        onDateChange(newDate);
      }
    }
  };

  // signalは表示対象が変わったときの中断用。中断後は、遅れて届いた古い応答で
  // 新しい一覧・読み込み中表示を上書きしない（issue #739）
  const fetchItems = useCallback(async (signal?: AbortSignal) => {
    if (isAuthPending) return;

    setLoading(true);
    setLoadError(null);
    try {
      // estimateは一覧応答に同梱される（issue #725）。基準日を渡し、
      // 品目ごとの/estimate呼び出し（N+1）は行わない
      const data = await apiFetch<Item[]>("/items", {
        demo: isDemo,
        targetUserId: selectedUserId,
        query: { date: selectedDate.toISOString() },
        signal,
      });
      if (signal?.aborted) return;
      const itemsList = Array.isArray(data) ? data : [];

      setItems(itemsList);
    } catch (error) {
      if (signal?.aborted) return;
      console.error("[StockList] fetchItems error:", error);
      setLoadError(toUserMessage(error));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [apiFetch, isAuthPending, isDemo, selectedDate, selectedUserId]);

  useEffect(() => {
    const controller = new AbortController();
    const initialFetch = async () => {
      await fetchItems(controller.signal);
    };

    initialFetch();
    return () => controller.abort();
  }, [fetchItems]);

  const deleteItem = async (itemId: string) => {
    try {
      if (isAuthPending) return;
      setActionError(null);
      await apiFetch(`/items/${itemId}`, {
        method: "DELETE",
        demo: isDemo,
        targetUserId: selectedUserId,
      });
      fetchItems();
    } catch (error) {
      console.error("Error deleting item:", error);
      setActionError(toUserMessage(error));
    }
  };

  const handleAddItem = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!newItemName || !newItemUnit) return;

    if (isAuthPending) {
      setActionError("認証の準備ができるまでお待ちください。");
      return;
    }

    setIsSubmitting(true);
    setActionError(null);
    try {
      await apiFetch("/items", {
        method: "POST",
        demo: isDemo,
        targetUserId: selectedUserId,
        body: {
          name: newItemName,
          unit: newItemUnit,
        },
      });
      setNewItemName("");
      setNewItemUnit("");
      setIsAdding(false);
      fetchItems();
    } catch (error) {
      console.error("[StockList] handleAddItem exception:", error);
      setActionError(toUserMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="container py-5">

      <div className="header-spacer mb-4 text-center">
        <p className="text-muted small">家庭用品在庫管理</p>
      </div>

      <main>
        <FamilySwitcher
          families={families}
          selectedUserId={selectedUserId}
          ownUserId={userId}
          onSelect={setSelectedOverride}
        />

        <div className="row mb-4 g-3">
          <div className="col-md-6">
            <label htmlFor="date-picker" className="form-label fw-bold">基準日付</label>
            <input
              id="date-picker"
              type="date"
              className="form-control"
              value={formatDate(selectedDate)}
              onChange={handleDateChangeInternal}
            />
          </div>
          <div className="col-md-6 d-flex align-items-end">
            {!isAdding ? (
              <button 
                onClick={() => setIsAdding(true)}
                className="btn btn-success d-flex align-items-center gap-2"
              >
                <Plus size={20} />
                新しい品目を追加
              </button>
            ) : (
              <button 
                onClick={() => setIsAdding(false)}
                className="btn btn-outline-secondary d-flex align-items-center gap-2"
              >
                <X size={20} />
                キャンセル
              </button>
            )}
          </div>
        </div>

        {isAdding && (
          <AddItemForm
            newItemName={newItemName}
            setNewItemName={setNewItemName}
            newItemUnit={newItemUnit}
            setNewItemUnit={setNewItemUnit}
            isSubmitting={isSubmitting}
            onSubmit={handleAddItem}
          />
        )}

        {actionError && (
          <div className="alert alert-danger" role="alert">{actionError}</div>
        )}

        <section className="mb-5">
          <h2 className="h5 mb-4 d-flex align-items-center justify-content-between">
            <div className="d-flex align-items-center">
              <Clock size={20} className="me-2 text-primary" />
              残量予測とステータス
            </div>
          </h2>
          {loadError && (
            <div className="alert alert-danger" role="alert">
              <p className="mb-2">{loadError}</p>
              <button className="btn btn-outline-danger btn-sm" onClick={() => fetchItems()}>
                再読み込み
              </button>
            </div>
          )}
          {!loadError && loading && (
            <div className="text-center py-5">
              <div className="spinner-border text-primary" role="status">
                <span className="visually-hidden">読み込み中...</span>
              </div>
            </div>
          )}
          {!loadError && !loading && (
            <div className="row row-cols-1 row-cols-md-2 row-cols-lg-3 g-4">
              {items.map((item) => (
                <StockItemCard
                  key={item.itemId}
                  item={item}
                  selectedDate={selectedDate}
                  linkUserId={selectedUserId !== userId ? selectedUserId : null}
                  onDelete={selectedUserId === userId || isDemo ? deleteItem : undefined}
                />
              ))}
              {items.length === 0 && (
                <div className="col-12 text-center py-5">
                  <p className="text-muted">まだ品目がありません。「新しい品目を追加」から登録しましょう。</p>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default StockList;