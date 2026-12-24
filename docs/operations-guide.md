# 運用ガイド (Operations Guide)

本システムでは、データの保護と可用性向上のため、以下のバックアップおよび運用体制をとっています。

## バックアップと復旧

- **DynamoDB Point-in-Time Recovery (PITR)**:
  - 主要なテーブル（`household-items`, `stock-history`）において PITR を有効化しています。
  - 過去 35 日間の任意の時点にデータを復旧できます。
  - 意図しないデータ削除や更新ミスが発生した際の保険として機能します。
- **自動バックアップと保護**:
  - CD パイプラインによるデプロイ直前に、DynamoDB データのスナップショットと JSON へのダンプを自動実行しています。
  - デプロイ時にはテーブル構造の破壊的変更を自動検知し、不用意なデータ消失を防止します。詳細は [CI/CD Pipeline Specification](cicd-pipeline-specification.md) を参照してください。

## 異常の通知と対応

障害に気づけるよう、次の仕組みを置いています（issue #715・#723）。

- **CD失敗の通知**: CDが失敗すると、「CD失敗」というタイトルのissueが起票されます。すでに未解決のissueがあれば、コメントが追加されます。GitHubアプリへ通知が届きます。LINEのSecretsが登録済みなら、LINEにも届きます。
- **デプロイ後の疎通確認**: CDの`smoke-test`ジョブが、デプロイされた本番APIを呼びます。ゲストでの一覧取得が200、認証なしが401、`/report-client-error`のルートが存在することを確認します。失敗するとCDが失敗します。
- **API Gatewayの5xxアラーム**: 5分間に5xxが1件以上あると、CloudWatch Alarmが発報します。運用監視用のLINE Botへ通知します。Secrets（`OPS_ALERT_LINE_CHANNEL_ACCESS_TOKEN`・`OPS_ALERT_LINE_USER_ID`）が未登録の場合、通知はスキップされます。

通知を受けたときの確認手順は次のとおりです。

1. CD失敗のissueから、失敗したrunを開き、失敗したジョブとログを確認します。
2. `smoke-test`が失敗した場合、デプロイ済みのLambdaが起動できていない可能性があります。`deploy-backend`のログと、Lambdaのログ（CloudWatch Logs）を確認します。
3. 原因が分からない場合は、一時workflowでLambdaのログを取得します（`sandbox-unreachable-investigation` Skill）。
4. 復旧後、「CD失敗」のissueをクローズします。

## イシューの自動着手

ラベル`ready-for-auto`を付けたイシューへ、Claudeが自動で着手し、PRを作ります（issue #983）。仕組みはdev-standardsの共通workflowです。詳細は、dev-standardsの`docs/claude-auto-pickup.md`と`docs/claude-auto-pickup-setup.md`を参照してください。

使うラベルは3つです。

| ラベル | 意味 |
| :--- | :--- |
| `ready-for-auto` | 準備が終わり、自動で着手してよい |
| `auto-running` | 作業中。着手時に自動で付き、終わると外れる |
| `needs-human` | 人の判断が要る。PRが作られなかったときに付く |

運用の要点は、次のとおりです。

- 上限は、1日100件・同時に1件です。超えた分は待機し、毎時、1件ずつ拾い直されます
- 作られたPRは、CIが成功すると、**人の確認なしで自動マージされ、本番へ反映されます**。そのため、`ready-for-auto`は、文書・テストなど、影響の小さいイシューだけに付けます。インフラ・認証・本番データに触れるイシューには、付けません
- 完了条件を、チェックリストで書き、判断が要る点は先に決めてから付けます。曖昧なまま付けません。書き方は、イシューのテンプレート（自動着手向けのイシュー）に沿います
- 止めたいときは、ラベルを外します。作業中なら、ActionsタブでClaude Pickupの実行を、キャンセルします
- `needs-human`が付いたら、イシューのコメントを読みます。答えたら、`needs-human`を外し、`ready-for-auto`を付け直します
- 「エラー」で止まったときは、PRがあるかを先に見ます。PRがあり、CIが成功していれば、作業は済んでいます

認証トークン（`CLAUDE_CODE_OAUTH_TOKEN`）は、リポジトリのSecretsへ登録します。値は、チャット・イシュー・PRに貼りません。

