// バックエンドAPI（backend/handler.js・serverless.yml）が返すデータの型。
// フロントエンド側で必要な範囲のみを定義する。

export interface Estimate {
  /** 消費データが無く予測できない場合はnull */
  estimatedDepletionDate?: string | null;
  dailyConsumption?: number;
  predictedStock?: number;
  /** 割合の基準となる数量が無い場合はnull */
  stockPercentage?: number | null;
  message?: string;
}

export interface Item {
  itemId: string;
  name: string;
  unit: string;
  currentStock: number;
  updatedAt: string;
  createdAt?: string;
  estimate?: Estimate | null;
}

export interface HistoryEntry {
  historyId: string;
  date: string;
  type: 'purchase' | 'consumption' | 'creation' | 'update';
  quantity: number;
  memo?: string;
  /** 在庫数直接修正（update）の修正後の在庫数（issue #729） */
  newStock?: number;
  /** 実際に操作したユーザー（家族が記録した場合に所有者と異なる。issue #717） */
  actorUserId?: string;
}

export interface FamilyMember {
  userId: string;
  displayName: string;
  email?: string;
  photoURL?: string;
}
