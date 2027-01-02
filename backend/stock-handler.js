const { GetCommand, QueryCommand, TransactWriteCommand } = require("@aws-sdk/lib-dynamodb");
const crypto = require("crypto");
const stockLogic = require("./stock-logic");
const { docClient, ITEMS_TABLE, HISTORY_TABLE } = require("./db-client");
const { jsonResponse, HttpError, requireItemId, parseJsonBody, errorResponse } = require("./http-helpers");
const { getUserId, assertNotDemoUser, resolveAuthorizedTargetUserId } = require("./auth");
const { validateQuantity, validateMemo, validateDate } = require("./validators");


// トランザクション失敗の理由をHTTPエラーへ変換する。
// 履歴キー衝突で再試行できる場合は "retry" を返す。
const convertTransactionError = (error, { clientSpecifiedDate, attempt }) => {
  const reasons = error.CancellationReasons || [];
  if (error.name !== "TransactionCanceledException") return null;
  if (reasons[0]?.Code === "ConditionalCheckFailed") {
    if (!clientSpecifiedDate && attempt === 0) return "retry";
    return new HttpError(409, "Duplicate history timestamp");
  }
  if (reasons[1]?.Code === "ConditionalCheckFailed") {
    // ALL_OLDの有無で「品目が無い」と「在庫不足」を区別する
    if (!reasons[1].Item) return new HttpError(404, "Item not found");
    return new HttpError(409, "Insufficient stock");
  }
  return null;
};

/**
 * 履歴の追加と品目の在庫数更新を1トランザクションで行う（issue #721）。
 * 存在しない品目への孤立した履歴、在庫不足での負数、履歴キー
 * （itemId＋date）の衝突による上書きを条件式で防ぐ。
 */
const applyStockChange = async ({
  userId, targetUserId, itemId, type, quantity, date, memo, averageConsumptionRate,
}) => {
  const now = new Date().toISOString();
  const clientSpecifiedDate = Boolean(date);
  let historyDate = date || now;

  const buildTransactItems = () => {
    const isPurchase = type === "purchase";
    const updateExpression = isPurchase
      ? "set currentStock = currentStock + :q, updatedAt = :updatedAt"
      : "set currentStock = currentStock - :q, averageConsumptionRate = :rate, updatedAt = :updatedAt";
    return [
      { Put: {
        TableName: HISTORY_TABLE(),
        Item: {
          // userIdは在庫の所有者（読み取り側の絞り込みキー）、actorUserIdは操作者（issue #717）
          userId: targetUserId,
          actorUserId: userId,
          historyId: crypto.randomUUID(),
          itemId,
          type,
          quantity,
          date: historyDate,
          memo,
        },
        ConditionExpression: "attribute_not_exists(itemId)",
      } },
      { Update: {
        TableName: ITEMS_TABLE(),
        Key: { userId: targetUserId, itemId },
        UpdateExpression: updateExpression,
        ConditionExpression: isPurchase
          ? "attribute_exists(itemId)"
          : "attribute_exists(itemId) AND currentStock >= :q",
        ExpressionAttributeValues: {
          ":q": quantity,
          ...(isPurchase ? {} : { ":rate": averageConsumptionRate }),
          ":updatedAt": now,
        },
        ReturnValuesOnConditionCheckFailure: "ALL_OLD",
      } },
    ];
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await docClient.send(new TransactWriteCommand({ TransactItems: buildTransactItems() }));
      break;
    } catch (error) {
      const converted = convertTransactionError(error, { clientSpecifiedDate, attempt });
      if (converted === "retry") {
        historyDate = new Date(new Date(historyDate).getTime() + 1).toISOString();
        continue;
      }
      throw converted || error;
    }
  }

  // トランザクションは更新後の値を返さないため、取得して応答する
  const { Item } = await docClient.send(new GetCommand({
    TableName: ITEMS_TABLE(),
    Key: { userId: targetUserId, itemId },
  }));
  return { ...Item, updatedAt: now };
};

const parseStockChangeRequest = async (event, permissionMessage) => {
  const userId = await getUserId(event);
  assertNotDemoUser(userId);
  const targetUserId = await resolveAuthorizedTargetUserId(event, userId, permissionMessage);
  const itemId = requireItemId(event);
  const body = parseJsonBody(event);
  return {
    userId,
    targetUserId,
    itemId,
    quantity: validateQuantity(body.quantity),
    date: validateDate(body.date),
    memo: validateMemo(body.memo),
  };
};

/**
 * 品目の履歴を全件取得する（issue #725）。
 * DynamoDBのQueryは1回で1MBまでしか返らないため、LastEvaluatedKeyが
 * 無くなるまで繰り返し、古い履歴が黙って欠落しないようにする。
 */
const queryAllHistory = async (itemId, ownerUserId, { scanIndexForward } = {}) => {
  const history = [];
  let exclusiveStartKey;
  do {
    const { Items, LastEvaluatedKey } = await docClient.send(new QueryCommand({
      TableName: HISTORY_TABLE(),
      KeyConditionExpression: "itemId = :itemId",
      FilterExpression: "#u = :userId",
      ExpressionAttributeNames: { "#u": "userId" },
      ExpressionAttributeValues: { ":itemId": itemId, ":userId": ownerUserId },
      ...(scanIndexForward === undefined ? {} : { ScanIndexForward: scanIndexForward }),
      ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
    }));
    history.push(...(Items || []));
    exclusiveStartKey = LastEvaluatedKey;
  } while (exclusiveStartKey);
  return history;
};

/**
 * クエリパラメータdateを予測の基準日として解釈する。
 * 省略時・解釈できない場合は現在時刻を使う（従来のestimateと同じ扱い）。
 */
const parseReferenceDate = (event) => {
  const { date } = event.queryStringParameters || {};
  if (date) {
    const parsedDate = new Date(date);
    if (!isNaN(parsedDate.getTime())) return parsedDate;
  }
  return new Date();
};

/**
 * 品目とその履歴から、在庫切れ推定の応答形を組み立てる（issue #725）。
 * GET /items/{itemId}/estimate の従来の応答と同じ形を返す純粋関数で、
 * 一覧・単品取得へestimateを同梱するために切り出した。
 */
const buildEstimate = (item, history, referenceDate = new Date()) => {
  if (!item.averageConsumptionRate || item.averageConsumptionRate <= 0) {
    return {
      estimatedDepletionDate: null,
      dailyConsumption: 0,
      currentStock: item.currentStock,
      message: "No consumption data available",
    };
  }
  const result = stockLogic.calculateEstimatedDepletion(item, history || [], referenceDate);
  if (!result.estimatedDepletionDate) {
    return {
      estimatedDepletionDate: null,
      dailyConsumption: 0,
      currentStock: item.currentStock,
      message: "No consumption data available",
    };
  }
  // dailyConsumptionは数値で返す（消費データが無い場合の0と型を揃える。issue #732）
  return { ...result, currentStock: item.currentStock };
};

exports.queryAllHistory = queryAllHistory;
exports.parseReferenceDate = parseReferenceDate;
exports.buildEstimate = buildEstimate;

/**
 * 在庫を追加する。
 */
exports.addStock = async (event) => {
  try {
    const request = await parseStockChangeRequest(event, "You do not have permission to add stock.");
    const item = await applyStockChange({ ...request, type: "purchase" });
    return jsonResponse(200, item, event);
  } catch (error) {
    return errorResponse(error, "addStock", event);
  }
};

/**
 * 平均消費ペースを計算する。今回の消費記録は、トランザクション前に
 * 取得した履歴へメモリ上で加えて算出する（issue #721）。
 */
const calculateAverageConsumptionRate = async (userId, itemId, pendingEntry) => {
  try {
    const historyData = await queryAllHistory(itemId, userId);

    return stockLogic.calculateAverageConsumptionRate(
      [...historyData, pendingEntry], new Date());
  } catch (error) {
    console.error("Error in calculateAverageConsumptionRate:", error);
    return 0;
  }
};

/**
 * 在庫を消費する。
 */
exports.consumeStock = async (event) => {
  try {
    const request = await parseStockChangeRequest(event, "You do not have permission to consume stock.");
    const averageConsumptionRate = await calculateAverageConsumptionRate(
      request.targetUserId,
      request.itemId,
      {
        userId: request.targetUserId,
        itemId: request.itemId,
        type: "consumption",
        quantity: request.quantity,
        date: request.date || new Date().toISOString(),
      }
    );
    const item = await applyStockChange({
      ...request, type: "consumption", averageConsumptionRate,
    });
    return jsonResponse(200, item, event);
  } catch (error) {
    return errorResponse(error, "consumeStock", event);
  }
};

/**
 * 消費履歴を取得する。
 */
exports.getConsumptionHistory = async (event) => {
  try {
    const userId = await getUserId(event);
    const targetUserId = await resolveAuthorizedTargetUserId(event, userId, "You do not have permission to access history.");
    const itemId = requireItemId(event);

    const history = await queryAllHistory(itemId, targetUserId, { scanIndexForward: false });

    return jsonResponse(200, history, event);
  } catch (error) {
    return errorResponse(error, "getConsumptionHistory", event);
  }
};

/**
 * 在庫切れ推定日を取得する。
 */
exports.getEstimatedDepletionDate = async (event) => {
  try {
    const userId = await getUserId(event);
    const targetUserId = await resolveAuthorizedTargetUserId(event, userId, "You do not have permission to access this estimate.");
    const itemId = requireItemId(event);

    const referenceDate = parseReferenceDate(event);

    // 品目情報を取得
    const { Item: item } = await docClient.send(new GetCommand({
      TableName: ITEMS_TABLE(),
      Key: { userId: targetUserId, itemId },
    }));

    if (!item) {
      throw new HttpError(404, "Item not found");
    }

    // 平均消費ペースが0以下の場合は、履歴を取得せずに早期リターン
    if (!item.averageConsumptionRate || item.averageConsumptionRate <= 0) {
      return jsonResponse(200, buildEstimate(item, [], referenceDate), event);
    }

    const historyData = await queryAllHistory(itemId, targetUserId);
    return jsonResponse(200, buildEstimate(item, historyData, referenceDate), event);
  } catch (error) {
    return errorResponse(error, "getEstimatedDepletionDate", event);
  }
};
