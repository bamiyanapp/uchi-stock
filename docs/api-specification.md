# API Specification (Backend API)

本アプリのバックエンド（AWS Lambda）で提供されている API の仕様です。
エンドポイントの定義は `backend/serverless.yml` の `functions` を正とします。

## 目次
- [1. エンドポイント一覧](#1-エンドポイント一覧)
- [2. 共通仕様](#2-共通仕様)
- [3. エンドポイント詳細](#3-エンドポイント詳細)
- [4. 認証](#4-認証)
- [5. エラーレスポンス](#5-エラーレスポンス)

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

### 家族の在庫を指定するクエリパラメータ

次のエンドポイントは、クエリパラメータ `?userId=<ユーザーID>` で対象ユーザーを指定できます。
対象は `createItem`・`getItems`・`updateItem`・`addStock`・`consumeStock` です。
`getConsumptionHistory`・`getEstimatedDepletionDate` も対象です。
指定したユーザーが家族関係に無い場合は `403` を返します。
省略した場合は、リクエストしたユーザー自身が対象になります。
品目の削除（`deleteItem`）は所有者本人のみが行えます。
`?userId=` に自分以外のユーザーを指定した場合は `403` を返します。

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

`averageConsumptionRate` は、消費の記録後に付与される項目です。
未記録の品目では含まれない場合があります。

---

## 3. エンドポイント詳細

### POST /items（createItem）

リクエストボディは `{ "name": "品目名", "unit": "単位" }` です。
どちらも必須であり、欠けている場合は `400` を返します。
成功時は `201` と、作成した品目オブジェクトを返します。
あわせて、種類 `creation` の履歴を1件記録します。
`?userId=` で家族を指定した場合は、家族の在庫として作成します。
履歴の `userId` は所有者、`actorUserId` は操作したユーザーになります。

### GET /items（getItems）

品目オブジェクトの配列を `200` で返します。
各品目の `updatedAt` は、最新の履歴日時に置き換えられます。
履歴が無い品目は、作成日時が使われます。
各品目には、在庫切れ推定 `estimate` が含まれます。
形は `GET /items/{itemId}/estimate` の応答と同じです。
クエリパラメータ `?date=<日時>` で、推定の基準日を指定できます。
解釈できない日時は無視され、現在時刻が基準になります。

### GET /items/{itemId}（getItem）

品目オブジェクトを1件、`200` で返します。
形は `GET /items` の各要素と同じで、`estimate` を含みます。
`?date=` で推定の基準日を指定できます。
品目が存在しない場合は `404` を返します。
家族権限が無い `?userId=` を指定した場合は `403` を返します。

### PUT /items/{itemId}（updateItem）

リクエストボディで `name`・`unit`・`currentStock` のいずれかを指定します。
指定した項目だけが更新されます。
1つも指定が無い場合は `400` を返します。
成功時は `200` と、更新後の品目オブジェクトを返します。
`currentStock` を含む場合（在庫数の直接修正）は、種類 `update` の履歴を1件記録します。
履歴の `quantity` は符号付きの差分、`newStock` は修正後の在庫数です。
品目名・単位だけの変更では履歴を記録しません。存在しない品目は `404` です。

### DELETE /items/{itemId}（deleteItem）

成功時は `204` を返します。レスポンスボディはありません。
品目に紐づく履歴もあわせて削除します。
存在しない品目の場合は `404` を返します。
`?userId=` に自分以外のユーザーを指定した場合は `403` を返します。

### POST /items/{itemId}/stock（addStock）

リクエストボディは `{ "quantity": 5, "date": "任意", "memo": "任意" }` です。
`quantity` は必須であり、正の数でなければ `400` を返します。
`date` を省略した場合は、リクエスト時刻が使われます。
種類 `purchase` の履歴を記録し、在庫数を増やします。
成功時は `200` と、更新後の品目オブジェクトを返します。

### POST /items/{itemId}/consume（consumeStock）

リクエストボディは `addStock` と同じ形です。
種類 `consumption` の履歴を記録し、在庫数を減らします。
あわせて平均消費ペースを再計算し、品目へ保存します。
成功時は `200` と、更新後の品目オブジェクトを返します。

### GET /items/{itemId}/history（getConsumptionHistory）

履歴オブジェクトの配列を、日時の降順で `200` で返します。
履歴は `userId`・`historyId`・`itemId`・`type` を持ちます。
ほかに `quantity`・`date`・`memo` を持ちます。
`type` は `creation`・`purchase`・`consumption`・`update` のいずれかです。

### GET /items/{itemId}/estimate（getEstimatedDepletionDate）

クエリパラメータ `?date=<日時>` で、推定の基準日を指定できます。
解釈できない日時は無視され、現在時刻が基準になります。
品目が存在しない場合は `404` を返します。
消費データが無い場合は、次の形を `200` で返します。

```json
{
  "estimatedDepletionDate": null,
  "dailyConsumption": 0,
  "currentStock": 10,
  "message": "No consumption data available"
}
```

推定できる場合は `estimatedDepletionDate` に推定日が入ります。
`dailyConsumption` は1日あたりの消費量です。
数値で返ります。

### POST /invitations（createInvitation）

リクエストボディは不要です。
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

リクエストボディは `{ "invitationToken": "招待トークン" }` です。
トークンが無い場合は `400` を返します。
招待が存在しない場合は `404` を返します。
自分自身の招待を受諾しようとした場合は `400` を返します。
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
各要素は `userId`・`displayName`・`photoURL`・`email` を持ちます。
プロフィールが未同期のユーザーは、表示名が `Unknown User` になります。

### DELETE /families/{familyUserId}（removeFamily）

家族共有を解除します。双方向の家族関係を1つのトランザクションで削除します。
成功時は `204` を返します。既に解除済みの場合も `204` です。
どちらの当事者からでも解除できます。ゲスト（`test-user`）は `403` です。

### POST /report-client-error（reportClientError）

認証不要のエンドポイントです。
フロントエンドの ErrorBoundary が捕捉した例外を受け取ります。
リクエストボディには、例外の `message` 等を含めます。
内容が不正な場合は `400` を返します。
成功時は `200` と `{ "message": "Error reported successfully" }` を返します。
受け取った内容は CloudWatch Logs へ記録されます。

---

## 4. 認証
原則として、すべての API リクエストには `Authorization: Bearer <ID_TOKEN>` ヘッダーが必要です。
例外は `POST /report-client-error` であり、認証なしで呼び出せます。

### テストモード（ログイン未済の場合）
ログインせずにアプリを試用できる「テストモード」を提供しています。
以下の条件を満たす場合、認証なしで API を利用できます。

-   `x-user-id` ヘッダーに `test-user` が指定されていること。
-   この場合、データは共有のテストユーザー領域に保存されます。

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
- `500 Internal Server Error`: サーバー内部での予期せぬエラー。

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
