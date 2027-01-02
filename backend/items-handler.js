const { PutCommand, GetCommand, UpdateCommand, DeleteCommand, QueryCommand, BatchWriteCommand } = require("@aws-sdk/lib-dynamodb");
const crypto = require("crypto");
const { docClient, ITEMS_TABLE, HISTORY_TABLE } = require("./db-client");
const { jsonResponse, HttpError, requireItemId, parseJsonBody, errorResponse } = require("./http-helpers");
const { getUserId, assertNotDemoUser, resolveAuthorizedTargetUserId } = require("./auth");
const { validateName, validateUnit, validateCurrentStock, validateMemo } = require("./validators");
const { queryAllHistory, buildEstimate, parseReferenceDate } = require("./stock-handler");
const { batchWriteAll } = require("./dynamo-batch");

/**
 * 新しい品目を登録する。
 */
exports.createItem = async (event) => {
  try {
    const userId = await getUserId(event);
    assertNotDemoUser(userId);
    // 家族の在庫を表示中の追加は、家族権限があれば所有者の在庫として作成する（issue #720）
    const targetUserId = await resolveAuthorizedTargetUserId(
      event, userId, "You do not have permission to add items to this inventory.");
    const body = parseJsonBody(event);
    const name = validateName(body.name);
    const unit = validateUnit(body.unit);

    const itemId = crypto.randomUUID();
    const now = new Date().toISOString();

    const item = {
      userId: targetUserId,
      itemId,
      name,
      unit,
      currentStock: 0,
      createdAt: now,
      updatedAt: now,
    };

    await docClient.send(new PutCommand({
      TableName: ITEMS_TABLE(),
      Item: item,
    }));

    // 履歴に追加
    await docClient.send(new PutCommand({
      TableName: HISTORY_TABLE(),
      Item: {
        userId: targetUserId,
        actorUserId: userId,
        historyId: crypto.randomUUID(),
        itemId,
        type: "creation",
        quantity: 0,
        date: now,
        memo: "Initial creation",
      },
    }));

    return jsonResponse(201, item, event);
  } catch (error) {
    return errorResponse(error, "createItem", event);
  }
};

/**
 * 品目へ、最新の履歴日時（updatedAt）と在庫切れ推定（estimate）を付ける。
 * 履歴は品目あたり1回だけ全件取得し、両方の組み立てに使う（issue #725）。
 * 以前は一覧取得の後に品目ごとのestimate APIが呼ばれ、履歴Queryも
 * 品目あたり複数回発生していた。
 */
const withUpdatedAtAndEstimate = async (item, targetUserId, referenceDate) => {
  let history = [];
  try {
    history = await queryAllHistory(item.itemId, targetUserId);
  } catch (error) {
    console.error(`Error fetching history for item ${item.itemId}:`, error);
  }
  const latestDate = history.reduce(
    (latest, entry) => (entry.date && (!latest || entry.date > latest) ? entry.date : latest),
    null
  );
  return {
    ...item,
    updatedAt: latestDate || item.createdAt, // 履歴がない場合は作成日時を使用
    estimate: buildEstimate(item, history, referenceDate),
  };
};

/**
 * 登録されているすべての品目を取得する。
 * クエリパラメータdate（省略時は現在）をestimateの基準日として受け付ける。
 */
exports.getItems = async (event) => {
  try {
    const userId = await getUserId(event);
    const targetUserId = await resolveAuthorizedTargetUserId(event, userId, "You do not have permission to access these items.");
    const referenceDate = parseReferenceDate(event);

    const { Items: items } = await docClient.send(new QueryCommand({
      TableName: ITEMS_TABLE(),
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": targetUserId },
    }));

    const itemsWithEstimate = await Promise.all(
      (items || []).map((item) => withUpdatedAtAndEstimate(item, targetUserId, referenceDate))
    );

    return jsonResponse(200, itemsWithEstimate, event);
  } catch (error) {
    return errorResponse(error, "getItems", event);
  }
};

/**
 * 品目を1件取得する（issue #725）。
 * getItemsの1要素と同じ形（updatedAt・estimate付き）で返し、無ければ404。
 * 詳細・更新画面が1品目のために全品目を取得しなくて済むようにする。
 */
exports.getItem = async (event) => {
  try {
    const userId = await getUserId(event);
    const targetUserId = await resolveAuthorizedTargetUserId(event, userId, "You do not have permission to access this item.");
    const itemId = requireItemId(event);
    const referenceDate = parseReferenceDate(event);

    const { Item: item } = await docClient.send(new GetCommand({
      TableName: ITEMS_TABLE(),
      Key: { userId: targetUserId, itemId },
    }));
    if (!item) {
      throw new HttpError(404, "Item not found");
    }

    return jsonResponse(
      200, await withUpdatedAtAndEstimate(item, targetUserId, referenceDate), event);
  } catch (error) {
    return errorResponse(error, "getItem", event);
  }
};

/**
 * 在庫数直接修正の履歴を記録し、応答用の品目を組み立てる（issue #729）。
 */
const recordStockCorrection = async ({
  userId, targetUserId, itemId, now, memo, previousItem, changes,
}) => {
  const newStock = changes.currentStock;
  const previousStock = previousItem?.currentStock ?? 0;
  await docClient.send(new PutCommand({
    TableName: HISTORY_TABLE(),
    Item: {
      userId: targetUserId,
      actorUserId: userId,
      historyId: crypto.randomUUID(),
      itemId,
      type: "update",
      quantity: newStock - previousStock,
      newStock,
      date: now,
      memo: memo || "Stock corrected directly",
    },
  }));
  return { ...previousItem, ...changes, updatedAt: now };
};

/**
 * 品目情報を更新する。
 */
exports.updateItem = async (event) => {
  try {
    const userId = await getUserId(event);
    assertNotDemoUser(userId);
    const targetUserId = await resolveAuthorizedTargetUserId(event, userId, "You do not have permission to update this item.");
    const itemId = requireItemId(event);
    const body = parseJsonBody(event);
    const { name, unit, currentStock } = body;
    const memo = validateMemo(body.memo);

    const now = new Date().toISOString();
    const ExpressionAttributeValues = {};
    const ExpressionAttributeNames = {};
    let updates = [];

    if (name !== undefined) {
      updates.push("#n = :name");
      ExpressionAttributeValues[":name"] = validateName(name);
      ExpressionAttributeNames["#n"] = "name";
    }
    if (unit !== undefined) {
      updates.push("unit = :unit");
      ExpressionAttributeValues[":unit"] = validateUnit(unit);
    }
    if (currentStock !== undefined) {
      updates.push("currentStock = :currentStock");
      ExpressionAttributeValues[":currentStock"] = validateCurrentStock(currentStock);
    }

    if (updates.length === 0) {
      throw new HttpError(400, "No update parameters provided");
    }

    updates.push("updatedAt = :updatedAt");
    ExpressionAttributeValues[":updatedAt"] = now;

    const UpdateExpression = "set " + updates.join(", ");

    // 在庫数の直接修正を含む場合だけ履歴を書く（issue #729）。
    // 品目名・単位だけの変更で履歴を書くと、予測の基準が変わってしまう。
    const hasStockChange = currentStock !== undefined;
    let Attributes;
    try {
      ({ Attributes } = await docClient.send(new UpdateCommand({
        TableName: ITEMS_TABLE(),
        Key: { userId: targetUserId, itemId },
        UpdateExpression,
        ExpressionAttributeValues,
        ExpressionAttributeNames: Object.keys(ExpressionAttributeNames).length > 0 ? ExpressionAttributeNames : undefined,
        // 存在しない品目を不完全な形で新規作成しない（issue #721）
        ConditionExpression: "attribute_exists(itemId)",
        ReturnValues: hasStockChange ? "ALL_OLD" : "ALL_NEW",
      })));
    } catch (error) {
      if (error.name === "ConditionalCheckFailedException") {
        throw new HttpError(404, "Item not found");
      }
      throw error;
    }

    const responseItem = hasStockChange
      ? await recordStockCorrection({
          userId, targetUserId, itemId, now, memo,
          previousItem: Attributes,
          changes: {
            ...(name !== undefined ? { name: ExpressionAttributeValues[":name"] } : {}),
            ...(unit !== undefined ? { unit: ExpressionAttributeValues[":unit"] } : {}),
            currentStock: ExpressionAttributeValues[":currentStock"],
          },
        })
      : { ...Attributes, updatedAt: now };

    return jsonResponse(200, responseItem, event);
  } catch (error) {
    return errorResponse(error, "updateItem", event);
  }
};

/**
 * 品目を削除する。
 */
exports.deleteItem = async (event) => {
  try {
    const userId = await getUserId(event);
    assertNotDemoUser(userId);
    const itemId = requireItemId(event);

    // 品目の削除は所有者のみ（issue #720）。家族の在庫を表示中の削除要求は
    // 黙って成功扱いにせず403を返す
    const requestedUserId = event.queryStringParameters?.userId;
    if (requestedUserId && requestedUserId !== userId) {
      throw new HttpError(403, "Only the owner can delete this item");
    }

    try {
      await docClient.send(new DeleteCommand({
        TableName: ITEMS_TABLE(),
        Key: { userId, itemId },
        ConditionExpression: "attribute_exists(itemId)",
      }));
    } catch (error) {
      if (error.name === "ConditionalCheckFailedException") {
        throw new HttpError(404, "Item not found");
      }
      throw error;
    }

    // 品目に紐づく履歴も全件削除する（孤立した履歴を残さない）
    await deleteItemHistory(itemId);
    return jsonResponse(204, "", event);
  } catch (error) {
    return errorResponse(error, "deleteItem", event);
  }
};

/**
 * 品目の履歴を、ページングしながら25件ずつBatchWriteで削除する。
 * BatchWriteは一部を未処理(UnprocessedItems)のまま正常応答することがあるため、
 * 共有のbatchWriteAllで再試行し、消し切れない場合は例外にする。
 */
const deleteItemHistory = async (itemId) => {
  let exclusiveStartKey;
  do {
    const { Items, LastEvaluatedKey } = await docClient.send(new QueryCommand({
      TableName: HISTORY_TABLE(),
      KeyConditionExpression: "itemId = :itemId",
      ExpressionAttributeValues: { ":itemId": itemId },
      ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
    }));
    exclusiveStartKey = LastEvaluatedKey;
    await batchWriteAll({
      ddb: docClient,
      BatchWriteCommand,
      tableName: HISTORY_TABLE(),
      deletes: (Items || []).map((entry) => ({ itemId: entry.itemId, date: entry.date })),
    });
  } while (exclusiveStartKey);
};
