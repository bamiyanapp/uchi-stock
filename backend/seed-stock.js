// デモ画面（test-user）のサンプルデータを投入する手動実行スクリプト（issue #730）。
// 他の利用者のデータを消さないよう、テーブルの全件走査はしない。
// 固定IDのサンプル品目だけを上書きする。
const { PutCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const crypto = require("crypto");
const { createDocClient, deleteItems } = require("./dynamo-client");
const stockLogic = require("./stock-logic");

const ITEMS_TABLE = "uchi-stock-app-items-v2";
const HISTORY_TABLE = "uchi-stock-app-stock-history-v4";
const DEMO_USER_ID = "test-user";
const DAY_MS = 24 * 60 * 60 * 1000;

// purchaseは[何日前, 数量]、consumedDaysAgoは消費した日（何日前か）
const SAMPLES = [
  { itemId: "demo-toilet-paper", name: "トイレットペーパー", unit: "ロール",
    purchase: [21, 12], consumeQuantity: 1, consumedDaysAgo: [18, 15, 12, 9, 6, 3] },
  { itemId: "demo-tissue", name: "ティッシュペーパー", unit: "箱",
    purchase: [30, 5], consumeQuantity: 1, consumedDaysAgo: [24, 17, 10, 3] },
  { itemId: "demo-detergent", name: "洗濯用洗剤", unit: "本",
    purchase: [40, 3], consumeQuantity: 1, consumedDaysAgo: [20] },
  { itemId: "demo-rice", name: "お米", unit: "kg",
    purchase: [28, 10], consumeQuantity: 2, consumedDaysAgo: [21, 14, 7] },
];

const buildSample = (sample, now) => {
  const dateOf = (daysAgo) => new Date(now.getTime() - daysAgo * DAY_MS).toISOString();
  const entry = (type, quantity, daysAgo) => ({
    userId: DEMO_USER_ID,
    actorUserId: DEMO_USER_ID,
    historyId: crypto.randomUUID(),
    itemId: sample.itemId,
    type,
    quantity,
    date: dateOf(daysAgo),
    memo: "サンプルデータ",
  });
  const [purchasedDaysAgo, purchasedQuantity] = sample.purchase;
  const history = [
    entry("purchase", purchasedQuantity, purchasedDaysAgo),
    ...sample.consumedDaysAgo.map((daysAgo) => entry("consumption", sample.consumeQuantity, daysAgo)),
  ];
  const item = {
    userId: DEMO_USER_ID,
    itemId: sample.itemId,
    name: sample.name,
    unit: sample.unit,
    currentStock: purchasedQuantity - sample.consumeQuantity * sample.consumedDaysAgo.length,
    averageConsumptionRate: stockLogic.calculateAverageConsumptionRate(history, now),
    createdAt: dateOf(purchasedDaysAgo),
    updatedAt: history[history.length - 1].date,
  };
  return { item, history };
};

// 履歴のキーは日時を含むため、再実行で積み上がらないよう、サンプル品目の分を先に消す
const deleteSampleHistory = async (docClient, itemId) => {
  let exclusiveStartKey;
  do {
    const { Items, LastEvaluatedKey } = await docClient.send(new QueryCommand({
      TableName: HISTORY_TABLE,
      KeyConditionExpression: "itemId = :itemId",
      FilterExpression: "userId = :userId",
      ExpressionAttributeValues: { ":itemId": itemId, ":userId": DEMO_USER_ID },
      ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
    }));
    await deleteItems(docClient, HISTORY_TABLE, Items || [], (h) => ({ itemId: h.itemId, date: h.date }));
    exclusiveStartKey = LastEvaluatedKey;
  } while (exclusiveStartKey);
};

const seed = async ({ dryRun = false, now = new Date() } = {}) => {
  const docClient = createDocClient();
  for (const sample of SAMPLES) {
    const { item, history } = buildSample(sample, now);
    console.log(`${item.name}: 在庫 ${item.currentStock}${item.unit}、履歴 ${history.length}件`);
    if (dryRun) continue;

    await deleteSampleHistory(docClient, item.itemId);
    for (const entry of history) {
      await docClient.send(new PutCommand({ TableName: HISTORY_TABLE, Item: entry }));
    }
    await docClient.send(new PutCommand({ TableName: ITEMS_TABLE, Item: item }));
  }
};

if (require.main === module) {
  seed({ dryRun: process.argv.includes("--dry-run") }).catch((error) => {
    console.error("Seeding failed:", error);
    // 手動起動のworkflowが成功扱いにならないようにする
    process.exitCode = 1;
  });
}

module.exports = { seed };
