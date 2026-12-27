# うちストック (uchi-stock) - 家庭用品の在庫管理アプリ

家庭の日用品の在庫を効率的に管理し、無くなる日を予測することで、買い忘れや買いすぎを防ぎます。

## 目次
- [0. インセプションデッキ（案）](#0-インセプションデッキ案)
- [1. 主な機能 (Features)](#1-主な機能-features)
- [2. 技術スタック (Tech Stack)](#2-技術スタック-tech-stack)
- [3. ドキュメント一覧 (Documentation)](#3-ドキュメント一覧-documentation)
- [4. クイックスタート (Quick Start)](#4-クイックスタート-quick-start)

---

## 0. インセプションデッキ（案）

目的・範囲・前提を10の問いで短くまとめる。以下は既存のREADME・実装から書いた案であり、本人の確認で確定する（issue #996）。

1. **我われはなぜここにいるのか（案）**: 家庭の日用品の買い忘れと買いすぎを無くし、在庫切れに慌てない暮らしにするため。
2. **エレベーターピッチ**: 家庭用品の在庫管理アプリ。品目ごとに在庫数と購入・消費の履歴を記録し、消費ペースから無くなる日を予測して知らせる。家族と在庫を共有できる。
3. **パッケージデザイン（案）**: 「無くなる前に分かる、うちの在庫」。在庫切れ予測と家族共有が目玉。
4. **やらないことリスト（案）**: ECサイト連携・自動発注・家計簿機能は持たない。店舗の在庫検索も範囲外とする。
5. **ご近所さんを探せ**: 利用者は本人と家族。開発は本人とAIエージェント、共通基盤はdev-standards。
6. **解決案を描く**: React（Vite）のフロントエンド + API Gateway + Lambda + DynamoDB。認証はFirebase Auth（Google SSO）。未ログインでもデモ画面で試せる。
7. **夜も眠れなくなる問題**: ゲスト（test-user）の共有データを無認証で書き換えられること（issue #730）、公開APIへの大量アクセスによる費用（issue #734）。
8. **期間を見極める（案）**: 期限は設けず、日常で使いながら少しずつ改善する。
9. **トレードオフスライダー（案）**: 記録の手間を減らすことを、予測の精密さより優先する。
10. **何がどれだけ必要か**: 開発はAIエージェントとの対話で進める。インフラ費用はLambda・DynamoDBの従量課金の範囲に収める。

---

## 1. 主な機能 (Features)

- **品目管理**: ユーザーが自由に品目を追加・編集・削除、購入単位の設定が可能。
- **在庫記録**: 現在の在庫数、追加購入の数量と購入日を記録。
- **消費状況の可視化**: 品目ごとの消費履歴をグラフなどで確認。
- **在庫切れ予測**: 消費ペースに基づき、在庫が無くなる日を推定。

---

## 2. 技術スタック (Tech Stack)

| 技術 | 名称 | 説明 |
| :---: | :--- | :--- |
| <img src="https://cdn.simpleicons.org/react/61DAFB" width="20" height="20" /> | **React** | UI構築ライブラリ (v19) |
| <img src="https://cdn.simpleicons.org/vite/646CFF" width="20" height="20" /> | **Vite** | 高速ビルドツール & 開発サーバー |
| <img src="./docs/resources/aws-icons/Asset-Package_07312025.49d3aab7f9e6131e51ade8f7c6c8b961ee7d3bb1/Architecture-Service-Icons_07312025/Arch_Database/32/Arch_Amazon-DynamoDB_32.svg" width="20" height="20" /> | **DynamoDB** | フルマネージド NoSQL データベース |
| <img src="./docs/resources/aws-icons/Asset-Package_07312025.49d3aab7f9e6131e51ade8f7c6c8b961ee7d3bb1/Architecture-Service-Icons_07312025/Arch_Compute/32/Arch_AWS-Lambda_32.svg" width="20" height="20" /> | **AWS Lambda** | サーバーレス・コンピューティング |
| <img src="https://cdn.simpleicons.org/firebase/FFCA28" width="20" height="20" /> | **Firebase Auth** | Google SSO 認証 |

---

## 3. ドキュメント一覧 (Documentation)

プロジェクトの詳細については、以下のドキュメントを参照してください。

### 設計・仕様
- [内部設計書](docs/internal-design.md): アーキテクチャ、アルゴリズム、データベース設計
- [API仕様書](docs/api-specification.md): バックエンド API のエンドポイント詳細
- [テスト戦略](docs/test-strategy.md): テスト方針とカバレッジ

### 開発・ガイド
- [セットアップガイド](docs/setup-guide.md): ローカル開発環境の構築手順
- [認証移行ガイド](docs/auth-migration.md): Firebase Auth への移行に関する詳細
- [CI/CD パイプライン仕様](docs/cicd-pipeline-specification.md): GitHub Actions による自動化

### 運用・管理
- [運用ガイド](docs/operations-guide.md): バックアップ、復旧、監視手順
- [リリースガイド](docs/release-guide.md): バージョン管理とリリース手順

---

## 4. クイックスタート (Quick Start)

詳細な手順は [セットアップガイド](docs/setup-guide.md) を参照してください。

### バックエンド
```bash
cd backend
npm install
npx serverless deploy
```

### フロントエンド
```bash
cd frontend
npm install
npm run dev
```
