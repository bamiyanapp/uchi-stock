import { useState, useEffect, useCallback, type ChangeEvent, type FormEvent } from "react";
import { Clock, Plus, X } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import StockItemCard from "./StockItemCard";
import AddItemForm from "./AddItemForm";
import FamilySwitcher from "./FamilySwitcher";
import type { Item, FamilyMember, Estimate } from "../types";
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

  const fetchFamilies = useCallback(async () => {
    try {
      const data = await apiFetch<FamilyMember[]>("/families", { demo: isDemo });
      setFamilies(data);
    } catch (err) {
      console.error("Failed to fetch families", err);
    }
  }, [apiFetch, isDemo]);

  useEffect(() => {
    // 家族一覧はpropUserIdの有無と無関係に取得する。Homeは常にpropUserIdを
    // 渡すため、旧条件では一度も取得されず切替UIが表示されなかった（issue #719）。
    // デモ・ゲスト・認証確定前は呼ばない。
    if (!isDemo && userId && userId !== 'pending' && userId !== 'test-user') {
      // fetchItemsと同じマウント時fetchパターン（setStateはawait後）。issue #253参照
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchFamilies();
    }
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

  const fetchItems = useCallback(async () => {
    if (isAuthPending) return;

    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiFetch<Item[]>("/items", {
        demo: isDemo,
        targetUserId: selectedUserId,
      });
      const itemsList = Array.isArray(data) ? data : [];

      // 各アイテムの在庫切れ予想を取得
      const itemsWithEstimates = await Promise.all(
        itemsList.map(async (item) => {
          try {
            const estData = await apiFetch<Estimate>(`/items/${item.itemId}/estimate`, {
              demo: isDemo,
              targetUserId: selectedUserId,
              query: { date: selectedDate.toISOString() },
            });
            return { ...item, estimate: estData };
          } catch (error) {
            console.error(`Error fetching estimate for item ${item.itemId}:`, error);
            return { ...item, estimate: null };
          }
        })
      );

      setItems(itemsWithEstimates);
    } catch (error) {
      console.error("[StockList] fetchItems error:", error);
      setLoadError(toUserMessage(error));
    } finally {
      setLoading(false);
    }
  }, [apiFetch, isAuthPending, isDemo, selectedDate, selectedUserId]);

  useEffect(() => {
    // fetchItemsは非同期関数で、setItems等の呼び出しはawait後（非同期）に発生する。
    // react-hooks/set-state-in-effectはこのマウント時fetchパターンを静的解析で
    // 誤検出する既知の課題があるため抑制する（issue #253参照）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchItems();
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