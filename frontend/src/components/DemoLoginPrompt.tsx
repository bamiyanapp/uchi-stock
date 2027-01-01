interface DemoLoginPromptProps {
  onLogin?: () => void;
}

// デモ画面は閲覧専用のため、品目追加の代わりにログインを案内する（issue #730）
export default function DemoLoginPrompt({ onLogin }: DemoLoginPromptProps) {
  return (
    <div className="d-flex align-items-center flex-wrap gap-2">
      <span className="text-muted">ログインすると、自分の在庫を登録・更新できます</span>
      <button type="button" onClick={onLogin} className="btn btn-primary">
        ログイン
      </button>
    </div>
  );
}
