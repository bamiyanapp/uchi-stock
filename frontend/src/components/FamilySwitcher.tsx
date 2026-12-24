import type { FamilyMember } from "../types";

interface FamilySwitcherProps {
  families: FamilyMember[];
  selectedUserId: string | null;
  ownUserId: string;
  onSelect: (userId: string) => void;
}

// StockList.tsxから分離（issue #633、max-lines上限対応）。表示する在庫
// （自分 / 家族）を切り替えるボタン群を独立したコンポーネントへ抽出した
export default function FamilySwitcher({ families, selectedUserId, ownUserId, onSelect }: FamilySwitcherProps) {
  if (families.length === 0) return null;

  return (
    <div className="mb-4">
      <span id="family-switcher-label" className="form-label d-inline-block fw-bold">表示する在庫を選択</span>
      <div className="d-flex gap-2 overflow-auto pb-2" role="group" aria-labelledby="family-switcher-label">
        <button
          className={`btn btn-sm ${selectedUserId === ownUserId ? 'btn-primary' : 'btn-outline-primary'} text-nowrap`}
          onClick={() => onSelect(ownUserId)}
          aria-pressed={selectedUserId === ownUserId}
        >
          自分の在庫
        </button>
        {families.map(member => (
          <button
            key={member.userId}
            className={`btn btn-sm ${selectedUserId === member.userId ? 'btn-primary' : 'btn-outline-primary'} text-nowrap`}
            onClick={() => onSelect(member.userId)}
            aria-pressed={selectedUserId === member.userId}
          >
            {member.displayName} の在庫
          </button>
        ))}
      </div>
    </div>
  );
}
