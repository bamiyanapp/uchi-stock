const { UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { docClient, RATE_LIMIT_TABLE } = require("./db-client");

// 認証なし公開エンドポイントの日次上限（issue #734）。
// osls（Serverless Framework互換）はREST APIステージのスロットリング設定を
// 持たない（生成テンプレートにAWS::ApiGateway::Stageが無く、resources.extensions
// でも上書きできないことを2026-12-27にpackage生成で確認）。そのため
// dev-standards/docs/daily-rate-limit-pattern.mdの方式（DynamoDBのUpdateItem
// ADD + ConditionExpressionで単一リクエスト判定）を、symlinkの新規作成を
// 避けるため本リポジトリ内に実装する。
// 識別子は送信元IP。カウンタ用テーブルはTTL属性expiresAtを有効にしておくこと。
// テーブル未設定・アクセス失敗時はfail-open（本来の機能を止めない）。

const DEFAULT_DAILY_LIMIT = 100;
const TTL_SECONDS = 60 * 60 * 25;

const dailyLimit = () => {
  const configured = Number.parseInt(process.env.CLIENT_ERROR_DAILY_LIMIT, 10);
  return Number.isInteger(configured) && configured > 0
    ? configured
    : DEFAULT_DAILY_LIMIT;
};

// REST API（v1）とHTTP API（v2）の両方から送信元IPを取り出す。
// 取れないときは"unknown"としてまとめて数える（例外を投げない）。
const sourceIp = (event) =>
  (event &&
    event.requestContext &&
    ((event.requestContext.identity &&
      event.requestContext.identity.sourceIp) ||
      (event.requestContext.http && event.requestContext.http.sourceIp))) ||
  "unknown";

/**
 * 上限内ならtrue、上限到達ならfalseを返す。
 * 通常の利用（1端末から1日100件のエラー報告）では到達しない水準にする。
 */
const checkClientErrorRateLimit = async (event) => {
  const tableName = RATE_LIMIT_TABLE();
  if (!tableName) return true;
  const today = new Date().toISOString().slice(0, 10);
  try {
    await docClient.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { key: `report-client-error#${sourceIp(event)}#${today}` },
        UpdateExpression: "ADD #count :one SET expiresAt = :expiresAt",
        ConditionExpression:
          "attribute_not_exists(#count) OR #count < :limit",
        ExpressionAttributeNames: { "#count": "count" },
        ExpressionAttributeValues: {
          ":one": 1,
          ":limit": dailyLimit(),
          ":expiresAt": Math.floor(Date.now() / 1000) + TTL_SECONDS,
        },
      })
    );
    return true;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    console.error("[RateLimit] check failed, allowing request", error.message);
    return true;
  }
};

module.exports = { checkClientErrorRateLimit, sourceIp, DEFAULT_DAILY_LIMIT };
