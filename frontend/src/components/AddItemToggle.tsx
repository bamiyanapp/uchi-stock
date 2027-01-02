import { Plus, X } from "lucide-react";

interface AddItemToggleProps {
  isAdding: boolean;
  onChange: (isAdding: boolean) => void;
}

// 品目追加フォームの開閉ボタン
export default function AddItemToggle({ isAdding, onChange }: AddItemToggleProps) {
  if (isAdding) {
    return (
      <button
        onClick={() => onChange(false)}
        className="btn btn-outline-secondary d-flex align-items-center gap-2"
      >
        <X size={20} />
        キャンセル
      </button>
    );
  }

  return (
    <button
      onClick={() => onChange(true)}
      className="btn btn-success d-flex align-items-center gap-2"
    >
      <Plus size={20} />
      新しい品目を追加
    </button>
  );
}
