# API Specification (Backend API)

本アプリのバックエンド（AWS Lambda）で提供されている API の仕様です。
エンドポイントの定義は `backend/serverless.yml` の `functions` を正とします。

## 目次
- [1. エンドポイント一覧](#1-エンドポイント一覧)
- [2. 共通仕様](#2-共通仕様)
- [3. エンドポイント詳細](#3-エンドポイント詳細)
- [4. 認証](#4-認証)
- [5. エラーレスポンス](#5-エラーレスポンス)
- [6. 入力値の制約](#6-入力値の制約)

---

## 1. エンドポイント一覧

| 関数名 | パス | メソッド | 説明 |
| :--- | :--- | :--- | :--- |
| createItem | `/items` | POST | 新しい品目を登録する。 |
| getItems | `/items` | GET | ユーザーに紐づくすべての品目を、在庫切れ推定（`estimate`）付きで取得する。 |
| getItem | `/items/{itemId}` | GET | 品目を1件、在庫切れ推定（`estimate`）付きで取得する。 |
| updateItem | `/items/{itemId}` | PUT | 品目情報（名称、単位、在庫数）を更新する。 |
| deleteItem | `/items/{itemId}` | DELETE | 品目を削除する。 |
| addStock | `/items/{itemId}/stock` | POST | 在庫を追加（購入）し、現在の在庫数を増加させる。 |
| consumeStock | `/items/{itemId}/consume` | POST | 在庫を消費し、現在の在庫数を減少させる。同時に平均消費ペースを再計算する。 |
| getConsumptionHistory | `/items/{itemId}/history` | GET | 品目の履歴（作成・購入・消費・更新）を取得する。 |
| getEstimatedDepletionDate | `/items/{itemId}/estimate` | GET | 現在の在庫数と消費ペースに基づき、在庫切れ推定日を計算して取得する。 |
| createInvitation | `/invitations` | POST | 家族招待用のトークンを発行する。 |
| acceptInvitation | `/invitations/accept` | POST | 招待を受諾し、双方向の家族関係を登録する。 |
| getInvitation | `/invitations/{token}` | GET | 受諾前に招待者を確認する。招待は消費しない。 |
| getFamilies | `/families` | GET | 家族関係にあるユーザーの一覧を取得する。 |
| removeFamily | `/families/{familyUserId}` | DELETE | 家族共有を解除する。双方向の関係を同時に削除する。 |
| reportClientError | `/report-client-error` | POST | フロントエンドの未捕捉例外を受け取り、ログへ残す。 |

`opsAlert` は SNS トリガーの関数であり、HTTP エンドポイントではありません。

---

## 2. 共通仕様

### 呼び出し回数の制限

API Gatewayのステージの既定スロットリングは、毎秒10リクエスト・バースト20です。
この上限は、メソッドごとに適用されます。API全体の合計の上限ではありません。
超えた呼び出しには、API Gatewayが `429` を返します。
この応答には、CORSのヘッダーが付きません。そのためブラウザでは通信エラーになります。
値は `backend/serverless.yml` の `custom.apiThrottle` で変更します。

### クエリパラメータ

| パラメータ | 対象 | 説明 |
| :--- | :--- | :--- |
| `userId` | `/items` で始まるすべてのエンドポイント | 対象の在庫の所有者。省略時はリクエストしたユーザー自身 |
| `date` | `getItems`・`getItem`・`getEstimatedDepletionDate` | 在庫切れ推定の基準日。省略時、または解釈できない日時の場合は現在時刻 |

`?userId=` に家族関係の無いユーザーを指定した場合は `403` を返します。
品目の削除（`deleteItem`）は所有者本人のみが行えます。
そのため `deleteItem` では、家族であっても自分以外を指定すると `403` を返します。

### 品目オブジェクト

品目を返すエンドポイントは、次の形のオブジェクトを返します。

```json
{
  "userId": "所有者のユーザーID",
  "itemId": "品目ID（UUID）",
  "name": "品目名",
  "unit": "単位",
  "currentStock": 10,
  "averageConsumptionRate": 0.5,
  "createdAt": "2026-12-17T00:00:00.000Z",
  "updatedAt": "2026-12-17T00:00:00.000Z"
}
```

`averageConsumptionRate` は、消費の記録時に保存される項目です。
消費を一度も記録していない品目には含まれません。

---

## 3. エンドポイント詳細

返しうるステータスコードの一覧は「[5. エラーレスポンス](#5-エラーレスポンス)」を参照してください。

### POST /items（createItem）

```json
{ "name": "トイレットペーパー", "unit": "ロール" }
```

`name`・`unit` はどちらも必須であり、欠けている場合は `400` を返します。
成功時は `201` と、作成した品目オブジェクトを返します。在庫数は `0` です。
あわせて、種類 `creation` の履歴を1件記録します。
`?userId=` で家族を指定した場合は、家族の在庫として作成します。
履歴の `userId` は所有者、`actorUserId` は操作したユーザーになります。

### GET /items（getItems）

品目オブジェクトの配列を `200` で返します。
各品目の `updatedAt` は、最新の履歴日時に置き換えられます。
履歴が無い品目は、作成日時が使われます。
各品目には、在庫切れ推定 `estimate` が含まれます。
形は `GET /items/{itemId}/estimate` の応答と同じです。

### GET /items/{itemId}（getItem）

品目オブジェクトを1件、`200` で返します。
形は `GET /items` の各要素と同じで、`estimate` を含みます。
品目が存在しない場合は `404` を返します。

### PUT /items/{itemId}（updateItem）

```json
{ "name": "品目名", "unit": "単位", "currentStock": 8, "memo": "棚卸し" }
```

`name`・`unit`・`currentStock` のうち、指定した項目だけが更新されます。
1つも指定が無い場合は `400` を返します。
成功時は `200` と、更新後の品目オブジェクトを返します。
`currentStock` を含む場合（在庫数の直接修正）は、種類 `update` の履歴を1件記録します。
履歴の `quantity` は符号付きの差分、`newStock` は修正後の在庫数です。
`memo` は省略可能で、この履歴にだけ保存されます。省略時は `Stock corrected directly` が入ります。
品目名・単位だけの変更では履歴を記録しません。存在しない品目は `404` です。

### DELETE /items/{itemId}（deleteItem）

成功時は `204` を返します。レスポンスボディはありません。
品目に紐づく履歴もあわせて削除します。
履歴の削除で未処理分が出た場合は、再試行します。
消し切れない場合は `500` を返します。このとき、品目は削除済みです。
存在しない品目の場合は `404` を返します。

### POST /items/{itemId}/stock（addStock）

```json
{ "quantity": 5, "date": "2026-12-17T00:00:00.000Z", "memo": "まとめ買い" }
```

`quantity` は必須です。`date`・`memo` は省略できます。
`date` を省略した場合は、リクエスト時刻が使われます。
種類 `purchase` の履歴を記録し、在庫数を増やします。
成功時は `200` と、更新後の品目オブジェクトを返します。
存在しない品目は `404` です。
同じ品目に同じ `date` の履歴が既にある場合は `409` を返し、何も記録しません。

### POST /items/{itemId}/consume（consumeStock）

リクエストボディと、`404`・`409` の条件は `addStock` と同じです。
加えて、在庫数が `quantity` に満たない場合も `409` を返します。
種類 `consumption` の履歴を記録し、在庫数を減らします。
あわせて平均消費ペースを再計算し、品目へ保存します。
成功時は `200` と、更新後の品目オブジェクトを返します。

### GET /items/{itemId}/history（getConsumptionHistory）

履歴オブジェクトの配列を、日時の降順で `200` で返します。
履歴が無い場合や、品目が存在しない場合は空の配列を返します。

```json
[
  {
    "userId": "所有者のユーザーID",
    "actorUserId": "操作したユーザーのID",
    "historyId": "履歴ID（UUID）",
    "itemId": "品目ID（UUID）",
    "type": "update",
    "quantity": -2,
    "newStock": 8,
    "date": "2026-12-17T00:00:00.000Z",
    "memo": "棚卸し"
  }
]
```

`type` は `creation`・`purchase`・`consumption`・`update` のいずれかです。
`newStock` は `update` の履歴だけが持ちます。
`memo` は、購入・消費の記録時に省略した場合は含まれません。
古い履歴には `actorUserId`・`newStock` が無い場合があります。

### GET /items/{itemId}/estimate（getEstimatedDepletionDate）

品目が存在しない場合は `404` を返します。
推定できる場合は、次の形を `200` で返します。

```json
{
  "estimatedDepletionDate": "2026-12-31T00:00:00.000Z",
  "dailyConsumption": 0.5,
  "predictedStock": 7,
  "lastPurchaseQuantity": 10,
  "stockPercentage": 70,
  "currentStock": 8
}
```

| 項目 | 説明 |
| :--- | :--- |
| `estimatedDepletionDate` | 在庫切れの推定日 |
| `dailyConsumption` | 1日あたりの消費量（数値） |
| `predictedStock` | 基準日時点の予測在庫 |
| `lastPurchaseQuantity` | 在庫割合の基準となる数量。直近の購入数量、または直接修正後の在庫数など。無い場合は `null` |
| `stockPercentage` | 基準の数量に対する予測在庫の割合（0〜100）。基準が無い、または0の場合は `null` |
| `currentStock` | 記録上の現在の在庫数 |

消費データが無い場合は、次の形を `200` で返します。

```json
{
  "estimatedDepletionDate": null,
  "dailyConsumption": 0,
  "currentStock": 10,
  "message": "No consumption data available"
}
```

### POST /invitations（createInvitation）

リクエストボディは不要です。ゲスト（`test-user`）は `403` です。
成功時は `201` と、次の形を返します。

```json
{
  "invitationToken": "招待トークン（UUID）",
  "expiresAt": 1766000000
}
```

`expiresAt` は有効期限の Unix Timestamp です。発行から24時間後です。

### GET /invitations/{token}（getInvitation）

受諾前に招待者を表示するための読み取り専用APIです。招待は消費しません。
認証必須で、ゲスト（`test-user`）は `403` を返します。
招待が存在しない・期限切れの場合は `404` を返します。
招待者のメールアドレスは返しません。

```json
{
  "inviterDisplayName": "招待者の表示名",
  "inviterPhotoURL": "招待者の写真URLまたはnull",
  "isOwnInvitation": false,
  "expiresAt": 1766000000
}
```

### POST /invitations/accept（acceptInvitation）

```json
{ "invitationToken": "招待トークン" }
```

トークンが無い場合は `400` を返します。
招待が存在しない・期限切れ・受諾済みの場合は `404` を返します。
自分自身の招待を受諾しようとした場合は `400` を返します。
ゲスト（`test-user`）は `403` です。
成功時は双方向の家族関係を登録し、招待を削除します。
レスポンスは `200` と、次の形です。

```json
{
  "message": "Family registration successful",
  "familyUserId": "招待者のユーザーID"
}
```

### GET /families（getFamilies）

家族関係にあるユーザーの配列を `200` で返します。

```json
[
  {
    "userId": "家族のユーザーID",
    "displayName": "表示名",
    "photoURL": "写真URLまたはnull",
    "email": "メールアドレスまたはnull"
  }
]
```

プロフィールが未同期のユーザーは、表示名が `Unknown User` になります。

### DELETE /families/{familyUserId}（removeFamily）

家族共有を解除します。双方向の家族関係を1つのトランザクションで削除します。
成功時は `204` を返します。既に解除済みの場合も `204` です。
どちらの当事者からでも解除できます。ゲスト（`test-user`）は `403` です。
自分自身を指定した場合は `400` を返します。

### POST /report-client-error（reportClientError）

認証不要のエンドポイントです。
フロントエンドの ErrorBoundary が捕捉した例外を受け取ります。

```json
{
  "message": "例外のメッセージ",
  "stack": "スタックトレース",
  "componentStack": "Reactのコンポーネントスタック",
  "url": "発生したページのURL"
}
```

`message` は必須であり、無い場合は `400` を返します。ほかは省略できます。
`message`・`url` は500文字、`stack`・`componentStack` は4000文字で切り詰めます。
成功時は `200` と `{ "message": "Error reported successfully" }` を返します。
受け取った内容は CloudWatch Logs へ記録されます。

---

## 4. 認証
原則として、すべての API リクエストには `Authorization: Bearer <ID_TOKEN>` ヘッダーが必要です。
例外は `POST /report-client-error` であり、認証なしで呼び出せます。

### テストモード（ログイン未済の場合）
ログインせずにアプリを試せる、閲覧専用の「テストモード」を提供しています。
`x-user-id` ヘッダーに `test-user` を指定すると、認証なしで共有のサンプルデータを読めます。

次の書き込み系 API は、`test-user` では `403` と `{ "message": "Demo mode is read-only" }` を返します。

-   `POST /items`
-   `PUT /items/{itemId}`
-   `DELETE /items/{itemId}`
-   `POST /items/{itemId}/stock`
-   `POST /items/{itemId}/consume`

次の「開発・テスト環境」の設定では拒否しません。

### 開発・テスト環境
開発およびテスト環境では、環境変数 `ALLOW_INSECURE_USER_ID=true` を設定することで、任意の `x-user-id` ヘッダーによる簡易認証が可能です。

詳細については [内部設計書](internal-design.md) の「ユーザー識別とセキュリティ」を参照してください。

---

## 5. エラーレスポンス
API はエラー発生時に以下の形式の JSON レスポンスを返します。サーバー内部の例外文・スタックトレースは返しません（issue #731）。

```json
{
  "message": "エラーの内容説明",
  "detail": "明示的に付けた補足（ある場合のみ）"
}
```

想定外のエラー（500）の場合は、`{ "message": "Internal Server Error" }` のみを返します。

主なステータスコードは以下のとおりです。
- `400 Bad Request`: リクエストボディの欠如、不正な JSON、必須パラメータの欠如など。
- `401 Unauthorized`: 認証情報の欠如、無効なトークンなど。
- `403 Forbidden`: 家族関係に無いユーザーの在庫を指定した場合など。
- `404 Not Found`: 指定されたアイテムや招待が見つからない場合。
- `409 Conflict`: 在庫不足での消費、または履歴の日時が重複した場合。
- `500 Internal Server Error`: サーバー内部での予期せぬエラー。

### エンドポイント別のステータスコード

`500` は、すべてのエンドポイントで返る可能性があります。
`401` は、認証不要の `reportClientError` を除くすべてで返る可能性があります。

| 関数名 | 成功 | 401・500以外のエラー |
| :--- | :--- | :--- |
| createItem | `201` | `400`・`403` |
| getItems | `200` | `403` |
| getItem | `200` | `403`・`404` |
| updateItem | `200` | `400`・`403`・`404` |
| deleteItem | `204` | `403`・`404` |
| addStock | `200` | `400`・`403`・`404`・`409` |
| consumeStock | `200` | `400`・`403`・`404`・`409` |
| getConsumptionHistory | `200` | `403` |
| getEstimatedDepletionDate | `200` | `403`・`404` |
| createInvitation | `201` | `403` |
| acceptInvitation | `200` | `400`・`403`・`404` |
| getInvitation | `200` | `400`・`403`・`404` |
| getFamilies | `200` | なし |
| removeFamily | `204` | `400`・`403` |
| reportClientError | `200` | `400` |

---

## 6. 入力値の制約

書き込み系APIでは、保存前に次の制約で検証し、違反した場合は `400` を返します（issue #718）。

| 項目 | 制約 |
| :--- | :--- |
| `quantity` | 数値。0より大きく100000以下 |
| `currentStock` | 数値。0以上100000以下 |
| `name` | 文字列。前後の空白を除いて1〜100文字 |
| `unit` | 文字列。前後の空白を除いて1〜20文字 |
| `memo` | 省略可。文字列で200文字以下 |
| `date` | 省略可。解釈可能な日付文字列。現在時刻より1日以上未来は不可。保存時はISO形式へ正規化 |
| `invitationToken` | 文字列で1〜100文字 |
