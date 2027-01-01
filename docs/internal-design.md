# 内部設計書 (Internal Design)

本ドキュメントでは、「うちストック」のバックエンドにおける主要なロジックおよび設計判断について詳述します。

## 目次
- [1. ユーザー識別とセキュリティ](#1-ユーザー識別とセキュリティ)
- [2. 在庫予測アルゴリズム](#2-在庫予測アルゴリズム)
- [3. データベース整合性](#3-データベース整合性)
- [4. 履歴の種類と定義](#4-履歴の種類と定義)
- [5. 家族共有機能 (Family Sharing)](#5-家族共有機能-family-sharing)
- [6. システム構成 (Architecture)](#6-システム構成-architecture)
- [7. UI設計](#7-ui設計)
- [8. データベース設計 (Database Design)](#8-データベース設計-database-design)

---

## 1. ユーザー識別とセキュリティ

### ユーザー特定ロジック
バックエンド（`auth.js`）では、以下の優先順位でユーザーID（`userId`）を特定します。

1.  **Firebase ID Token**: `Authorization: Bearer <token>` ヘッダーから取得。`firebase-admin` SDKを使用してトークンを検証し、UIDを取得します。また、この時に取得されるメールアドレスや表示名などのプロフィール情報は、`users` テーブルに自動的に同期されます。書き込むのは、内容が変わった場合、または前回の同期から24時間以上経った場合だけです。
2.  **テストモード**: `x-user-id: test-user` が指定されている場合、認証なしでアクセスを許可します。これはログイン未済のユーザーが試用するための仕様です。書き込みは拒否します（次項）。
3.  **開発用 fallback**: `x-user-id` ヘッダー。開発およびローカルテスト環境での利便性のために維持（`ALLOW_INSECURE_USER_ID=true` または `NODE_ENV=test` の場合のみ有効）。

### テストモードは閲覧専用
`test-user`のデータは全訪問者が共有します。書き換えを防ぐため、品目と在庫の書き込み系ハンドラは`assertNotDemoUser`で`403 Demo mode is read-only`を返します（issue #730）。`NODE_ENV=test`または`ALLOW_INSECURE_USER_ID=true`の場合は拒否しません。

画面側は、デモ画面の一覧で追加・削除・在庫更新の操作を表示せず、ログインを案内します。

サンプルデータは`backend/seed-stock.js`で投入します。固定IDのサンプル品目だけを上書きし、他の利用者のデータには触れません。

### セキュリティ上の注意
本番環境では必ず Firebase ID Token による検証をします。`FIREBASE_SERVICE_ACCOUNT` 環境変数にサービスアカウントキーを設定する必要があります。

---

## 2. 在庫予測アルゴリズム

在庫切れ予測は、過去の消費実績に基づき、現在の在庫がいつ枯渇するかを推定します。

### 平均消費ペースの算出 (`calculateAverageConsumptionRate`)
消費イベント（`consumption`）の履歴から日次の平均消費量を計算します。

-   **観測期間**: 種別を問わず最も古い履歴（登録・購入を含む）の日時から現在（`new Date()`）までの期間。最初の消費記録から数えると、その記録より前の消費期間が分母から抜けてペースが過大になるためである（issue #726）。
-   **計算式**: `総消費量 / 観測期間（日）`
-   **制約**:
    -   消費履歴が1件でも算出する。消費履歴が無い場合、または観測期間が1日未満の場合は0（予測不可）を返す。
    -   計算された値は品目テーブルの `averageConsumptionRate` 属性にキャッシュされ、消費イベントのたびに更新される。

### 在庫切れ推定日の計算 (`getEstimatedDepletionDate`)
APIリクエスト時の「基準日（デフォルトは現在）」における在庫状況を予測します。

1.  **予測在庫の算出**:
    -   最後に在庫が確定したイベント（登録、購入、消費、在庫数の直接修正）からの経過日数を計算。
    -   `予測在庫 = 現在の在庫数 - (平均消費ペース * 経過日数)`
2.  **推定日の算出**:
    -   `残りの日数 = 予測在庫 / 平均消費ペース`
    -   `推定日 = 基準日 + 残りの日数`

### 在庫割合 (`stockPercentage`) の算出
現在の予測在庫が、基準となる在庫量（最後に購入した数量、または直近の在庫設定値）に対して何％残っているかを計算します。UIでの進捗バーや警告表示に使用されます。

---

## 3. データベース整合性

### 在庫更新の原子性
在庫の追加や消費では、履歴追加と `currentStock` 更新を
DynamoDB Transactionsで1つにまとめます。
両方成功するか、両方失敗するかのどちらかになります。
条件式により、存在しない品目への履歴追加（`404`）と在庫不足での消費（`409`）を防ぎます。
在庫は負になりません。
履歴キー（`itemId`＋`date`）の衝突による上書きも防ぎます。
クライアント指定日時の衝突は `409` です。
サーバーが生成した日時の衝突は、1ミリ秒進めて1回だけ再試行します。
平均消費ペースは、トランザクションの前に取得した履歴へ今回の記録を加えて算出します。
トランザクションは更新後の値を返さないため、成功後に品目を読み直して応答します。
品目情報の更新（`updateItem`）も、存在しない品目では `404` を返し、不完全な品目を作成しません。

### 画面側の失敗時の扱い
在庫の更新画面は、消費と購入を別々のリクエストで順に送ります。
消費の登録後に購入が失敗した場合は、消費の入力欄を0へ戻します。
再送信しても、消費は二重に登録されません。
`409` の場合は、他の人が在庫を更新した可能性を案内し、最新の在庫数を読み直します。

---

## 4. 履歴の種類と定義

| 種類 (type) | 発生タイミング | 用途 |
| :--- | :--- | :--- |
| `creation` | 品目の新規登録時 | 初期データの追跡 |
| `purchase` | 在庫の追加時 | 在庫割合の基準値として使用 |
| `consumption` | 在庫の消費時 | 消費ペース計算の母集団 |
| `update` | 在庫数の直接修正時（`updateItem`で`currentStock`を指定） | `quantity`は符号付き差分、`newStock`は修正後の在庫数。消費ペースには含めず、在庫割合の基準として使う。品目名・単位だけの変更では記録しない |

---

## 5. 家族共有機能 (Family Sharing)

### 概要
ユーザーが家族を招待し、在庫情報を相互に共有・更新できる機能です。

### 招待フロー
1.  **招待URL発行**: ユーザー（招待者）がAPIを叩き、一意の `invitationToken` を発行します。
2.  **送付**: 招待者はURL（例: `https://.../invite/{token}`）をSNS等で相手に送ります。
3.  **確認**: 相手がURLを開き、ログイン（未ログインの場合）すると、招待者の表示名が表示されます。URLを開いただけでは家族関係は成立しません。
4.  **受領・登録**: 相手が「承認する」を押すと、家族関係が `families` テーブルに記録されます。キャンセルした場合は何も送信しません。

### 共有モデル
-   **双方向共有**: AがBを招待して成立した場合、AはBの在庫を、BはAの在庫を参照・更新できるようになります。
-   **解除**: どちらの当事者からでも、家族一覧画面から共有を解除できます。双方向の関係レコードを1つのトランザクションで同時に削除します。
-   **権限**: 家族メンバーは、相手の在庫について品目一覧・履歴・推定日の「参照」が可能です。品目情報の「編集」（`updateItem`）も可能です。在庫の「追加」（購入の記録）と「消費」の記録も可能です。対象はクエリパラメータ `?userId=` で指定します。品目の新規作成（`createItem`）も家族の在庫に対して行えます（作成履歴は所有者の履歴として記録し、操作者は `actorUserId` に残します）。品目の削除（`deleteItem`）は所有者本人のみが行え、家族の品目は削除できません。削除時は品目に紐づく履歴も全件削除します。

### シーケンス
```mermaid
sequenceDiagram
    participant A as 招待者 (User A)
    participant B as 被招待者 (User B)
    participant S as Backend / DB

    A->>S: 招待トークン発行リクエスト
    S-->>A: invitationToken 返却
    A->>B: 招待URLを送付
    B->>S: 招待URLアクセス & ログイン
    B->>S: 招待内容の確認 (token)
    S-->>B: 招待者の表示名
    B->>S: 承認後に招待受諾 (token)
    S->>S: 家族関係登録 (A <-> B)
    S-->>B: 登録完了
    B->>S: Aの在庫一覧リクエスト
    S-->>B: Aの在庫データを返却
```

![家族招待シーケンス図](https://raw.githubusercontent.com/bamiyanapp/uchi-stock/docs-diagrams/latest/internal-design-1.png?21a331390ec37b1c9d0a0db4c1c09967642c19e1)

---

## 6. システム構成 (Architecture)

### システム構成図

```mermaid
graph TD
    subgraph "Frontend (GitHub Pages)"
        I[React + Vite]
    end

    subgraph "Auth"
        C[Firebase Authentication / Google SSO]
    end

    subgraph "Backend (AWS)"
        J[API Gateway] --> K[AWS Lambda];
        K --> L[DynamoDB];
    end

    I -- Login --> C;
    I -- API Request with ID Token --> J;
```

![システム構成図](https://raw.githubusercontent.com/bamiyanapp/uchi-stock/docs-diagrams/latest/internal-design-2.png?61752f1aa165c867282098050747c4e379db9241)

### 画面遷移図

```mermaid
graph TD
    Login[Google ログイン画面] --> |ログイン成功| Home[在庫一覧画面: /uchi-stock/userId]
    Home --> |「家族を招待」をクリック| Invite[招待URL発行画面]
    Home --> |「家族の在庫を表示」をクリック| HomeShared[在庫一覧画面: 家族選択中]
    Invite --> |URLコピー| Home
    LoginAccept[招待URLアクセス/ログイン] --> |受諾成功| Home
    
    Home --> |品目名をクリック| Detail[品目詳細・履歴画面]
    Home --> |「在庫を更新する」をクリック| Update[在庫更新画面]
    Detail --> |「在庫を更新する」をクリック| Update
    Update --> |「更新を保存する」をクリック| Detail
    Detail --> |「在庫一覧へ戻る」をクリック| Home
    Home --> |ログアウト| Login[ログイン前トップ: /]

    Any --> |存在しないパス/品目| NotFound[NotFound 画面]
    NotFound --> |「在庫一覧に戻る」をクリック| Home
```

![画面遷移図](https://raw.githubusercontent.com/bamiyanapp/uchi-stock/docs-diagrams/latest/internal-design-3.png?61752f1aa165c867282098050747c4e379db9241)

### 画面一覧

| 画面名 | パス | 説明 |
| :--- | :--- | :--- |
| 在庫一覧 (未ログイン) | `/` | ログインを促す、またはアプリの概要を表示します。 |
| 在庫一覧 (ログイン済) | `/uchi-stock/{userId}` | ログインユーザーに紐づく品目の一覧、現在の在庫数、および在庫切れ予想日を表示します。家族の在庫への切り替えUIを含み、共通ヘッダーにログインユーザーの情報が表示されます。 |
| 家族招待 | `/invite/manage` | 招待URLの発行および現在の家族一覧を表示します。 |
| 招待受諾 | `/invite/{token}` | 招待URLのランディングページ。ログイン後に招待者を表示し、承認したときだけ家族登録を実行します。 |
| 品目詳細・履歴 | `/item/{itemId}` | 特定の品目の詳細情報と、これまでの在庫変動履歴（購入・消費）を表示します。 |
| 在庫更新 | `/item/{itemId}/update` | 在庫数の追加（購入）や消費を記録し、現在の在庫数を更新します。 |
| NotFound | `*` (全ルート) | 指定された品目やページが存在しない場合に表示し、ホームへの導線を提供します。 |

---

## 7. UI設計

### 共通コンポーネント: ヘッダー (`Header.jsx`)
全ての主要画面（在庫一覧、詳細、更新）に固定表示されます。
-   **位置**: 画面最上部に固定 (`position: fixed`)。
-   **内容**:
    -   左側: 「家族を招待」ボタン（ログイン時のみ表示）。
    -   中央: アプリ名「うちストック」（トップへのリンク）。
    -   右側: ログインユーザーのアイコン、表示名、および「ログアウト」ボタン。

### ログアウト挙動
-   ログアウトボタン押下時、認証状態を解除するとともに、必ず未ログイン状態のトップ画面（`/`）へ遷移します。

---

## 8. データベース設計 (Database Design)

### 1. household-items
家庭用品の品目情報を格納するテーブル。

| 属性名 | 型 | キー | 説明 |
| :--- | :--- | :--- | :--- |
| userId | String | Partition Key | ログインユーザーID (Firebase UID) |
| itemId | String | Sort Key | 品目の一意識別子 (UUID) |
| name | String | - | 品目名 |
| unit | String | - | 単位（例: 個, パック, 本） |
| currentStock | Number | - | 現在の在庫数 |
| averageConsumptionRate | Number | - | 日次の平均消費量（消費の記録時に保存。未記録の品目には無い） |
| createdAt | String | - | 作成日時 (ISO8601) |
| updatedAt | String | - | 更新日時 (ISO8601) |

### 2. stock-history
品目の購入・消費履歴を格納するテーブル。
キー設計は、パーティションキー `itemId` とソートキー `date` の組み合わせです。
そのため、同一品目・同一日時の履歴は1件だけが保持されます。
`historyId` はキーではなく、通常の属性です。

同じ `date` で再度書き込んだときの動作は、履歴の種類で異なります。

- **購入・消費**: 条件付きの書き込みで衝突を検知し、上書きしません。日時の指定がある場合は `409` を返します。日時の指定が無い場合は、1ミリ秒ずらして1回だけ再試行します。
- **登録・在庫数の直接修正**: 処理時刻を `date` に使い、条件は付けません。同じミリ秒の履歴が既にある場合は上書きします。

グローバルセカンダリインデックス `UserIdIndex`（`userId`＋`date`）も定義しています。現在のAPIは使っていません。

| 属性名 | 型 | キー | 説明 |
| :--- | :--- | :--- | :--- |
| itemId | String | Partition Key | 品目ID |
| date | String | Sort Key | 日付 (ISO8601) |
| userId | String | - | 在庫の所有者のユーザーID（履歴の読み取りはこの値で絞り込む） |
| actorUserId | String | - | 実際に操作したユーザーID（家族が記録した場合は所有者と異なる。issue #717） |
| historyId | String | - | 履歴の一意識別子 (UUID) |
| type | String | - | 履歴の種類（"creation", "purchase", "consumption", "update"） |
| quantity | Number | - | 数量（`update` では符号付きの差分） |
| newStock | Number | - | 修正後の在庫数（`update` のみ） |
| memo | String | - | メモ (任意) |

### 3. users
ユーザーのプロフィール情報を管理するテーブル。デバッグのしやすさの向上および将来の共有機能（お友達登録）のために使用されます。

| 属性名 | 型 | キー | 説明 |
| :--- | :--- | :--- | :--- |
| userId | String | Partition Key | ログインユーザーID (Firebase UID) |
| email | String | GSI (EmailIndex) | メールアドレス |
| displayName | String | - | 表示名 |
| photoURL | String | - | プロフィール画像URL |
| updatedAt | String | - | 最終同期日時 (ISO8601) |

### 4. families
ユーザー間の家族関係を管理するテーブル。

| 属性名 | 型 | キー | 説明 |
| :--- | :--- | :--- | :--- |
| userId | String | Partition Key | ユーザーID (自分) |
| familyUserId | String | Sort Key | 家族のユーザーID (相手) |
| relationType | String | - | 関係の種類（"member"） |
| createdAt | String | - | 登録日時 |

※ AがBを招待した場合、`userId=A, familyUserId=B` と `userId=B, familyUserId=A` の2レコードを作成することで双方向共有を実現します。

### 5. invitations
未完了の招待情報を管理するテーブル。

| 属性名 | 型 | キー | 説明 |
| :--- | :--- | :--- | :--- |
| invitationToken | String | Partition Key | 招待用トークン (UUID) |
| inviterUserId | String | - | 招待者のユーザーID |
| expiresAt | Number | - | 有効期限 (TTL用、Unix Timestamp) |
| createdAt | String | - | 発行日時 |
