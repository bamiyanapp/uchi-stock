const { PutCommand, UpdateCommand, DeleteCommand, QueryCommand, BatchWriteCommand } = require("@aws-sdk/lib-dynamodb");
const crypto = require("crypto");
const { docClient, ITEMS_TABLE, HISTORY_TABLE } = require("./db-client");
const { jsonResponse, HttpError, requireItemId, parseJsonBody, errorResponse } = require("./http-helpers");
const { getUserId, resolveAuthorizedTargetUserId } = require("./auth");
const { validateName, validateUnit, validateCurrentStock, validateMemo } = require("./validators");

/**
 * 新しい品目を登録する。
 */
exports.createItem = async (event) => {
  try {
    const userId = await getUserId(event);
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
 * 各アイテムの最新の履歴日時を取得する。
 */
const getLatestUpdateDate = async (itemId) => {
  try {
    const { Items } = await docClient.send(new QueryCommand({
      TableName: HISTORY_TABLE(),
      KeyConditionExpression: "itemId = :itemId",
      ScanIndexForward: false,
      Limit: 1,
      ExpressionAttributeValues: { ":itemId": itemId },
    }));
    return Items && Items.length > 0 ? Items[0].date : null;
  } catch (error) {
    console.error(`Error fetching latest update date for item ${itemId}:`, error);
    return null;
  }
};

/**
 * 登録されているすべての品目を取得する。
 */
exports.getItems = async (event) => {
  try {
    const userId = await getUserId(event);
    const targetUserId = await resolveAuthorizedTargetUserId(event, userId, "You do not have permission to access these items.");

    const { Items: items } = await docClient.send(new QueryCommand({
      TableName: ITEMS_TABLE(),
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": targetUserId },
    }));

    const itemsWithUpdatedAt = await Promise.all((items || []).map(async (item) => {
      const latestDate = await getLatestUpdateDate(item.itemId);
      return {
        ...item,
        updatedAt: latestDate || item.createdAt // 履歴がない場合は作成日時を使用
      };
    }));

    return jsonResponse(200, itemsWithUpdatedAt, event);
  } catch (error) {
    return errorResponse(error, "getItems", event);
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
    const history = Items || [];
    for (let i = 0; i < history.length; i += 25) {
      await docClient.send(new BatchWriteCommand({
        RequestItems: {
          [HISTORY_TABLE()]: history.slice(i, i + 25).map((entry) => ({
            DeleteRequest: { Key: { itemId: entry.itemId, date: entry.date } },
          })),
        },
      }));
    }
  } while (exclusiveStartKey);
};
