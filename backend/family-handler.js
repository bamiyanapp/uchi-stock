const { GetCommand, PutCommand, QueryCommand, TransactWriteCommand } = require("@aws-sdk/lib-dynamodb");
const crypto = require("crypto");
const { docClient, USERS_TABLE, FAMILIES_TABLE, INVITATIONS_TABLE } = require("./db-client");
const { jsonResponse, HttpError, parseJsonBody, errorResponse } = require("./http-helpers");
const { getUserId } = require("./auth");
const { validateInvitationToken } = require("./validators");

/**
 * 招待URL用のトークンを発行する。
 */
exports.createInvitation = async (event) => {
  try {
    const userId = await getUserId(event);
    if (userId === "test-user") {
      throw new HttpError(403, "Guest users cannot create invitations");
    }
    const invitationToken = crypto.randomUUID();
    const now = new Date();
    const expiresAt = Math.floor(now.getTime() / 1000) + (24 * 60 * 60); // 24時間後

    await docClient.send(new PutCommand({
      TableName: INVITATIONS_TABLE(),
      Item: {
        invitationToken,
        inviterUserId: userId,
        expiresAt,
        createdAt: now.toISOString(),
      },
    }));

    return jsonResponse(201, { invitationToken, expiresAt }, event);
  } catch (error) {
    return errorResponse(error, "createInvitation", event);
  }
};

/**
 * 招待の内容を確認する（issue #727）。受諾前に招待者を表示するための
 * 読み取り専用APIで、招待は消費しない。メールアドレスは返さない。
 */
exports.getInvitation = async (event) => {
  try {
    const userId = await getUserId(event);
    if (userId === "test-user") {
      throw new HttpError(403, "Guest users cannot view invitations");
    }
    const invitationToken = validateInvitationToken(event.pathParameters?.token);
    const { Item: invitation } = await docClient.send(new GetCommand({
      TableName: INVITATIONS_TABLE(),
      Key: { invitationToken },
    }));
    if (!invitation || invitation.expiresAt <= Math.floor(Date.now() / 1000)) {
      throw new HttpError(404, "Invitation not found or expired");
    }
    const { Item: inviter } = await docClient.send(new GetCommand({
      TableName: USERS_TABLE(),
      Key: { userId: invitation.inviterUserId },
    }));
    return jsonResponse(200, {
      inviterDisplayName: inviter?.displayName || "Unknown User",
      inviterPhotoURL: inviter?.photoURL || null,
      isOwnInvitation: invitation.inviterUserId === userId,
      expiresAt: invitation.expiresAt,
    }, event);
  } catch (error) {
    return errorResponse(error, "getInvitation", event);
  }
};

/**
 * 招待を受諾し、家族登録を行う。
 */
exports.acceptInvitation = async (event) => {
  try {
    const userId = await getUserId(event);
    if (userId === "test-user") {
      throw new HttpError(403, "Guest users cannot accept invitations");
    }
    const body = parseJsonBody(event);
    const invitationToken = validateInvitationToken(body.invitationToken);

    // 招待情報の取得
    const { Item: invitation } = await docClient.send(new GetCommand({
      TableName: INVITATIONS_TABLE(),
      Key: { invitationToken },
    }));

    // TTL削除は期限から遅れることがあるため、期限をコードでも確認する（issue #722）
    if (!invitation || invitation.expiresAt <= Math.floor(Date.now() / 1000)) {
      throw new HttpError(404, "Invitation not found or expired");
    }

    const inviterUserId = invitation.inviterUserId;
    if (inviterUserId === userId) {
      throw new HttpError(400, "You cannot invite yourself");
    }

    const now = new Date().toISOString();

    // 招待の消費と双方向の家族関係登録を1トランザクションにする（issue #722）。
    // 同じ招待の二重受諾・期限切れ受諾・片方向だけの関係を防ぐ。
    try {
      await docClient.send(new TransactWriteCommand({
        TransactItems: [
          { Delete: {
            TableName: INVITATIONS_TABLE(),
            Key: { invitationToken },
            ConditionExpression: "attribute_exists(invitationToken) AND expiresAt > :now",
            ExpressionAttributeValues: { ":now": Math.floor(Date.now() / 1000) },
          } },
          { Put: {
            TableName: FAMILIES_TABLE(),
            Item: { userId, familyUserId: inviterUserId, relationType: "member", createdAt: now },
          } },
          { Put: {
            TableName: FAMILIES_TABLE(),
            Item: { userId: inviterUserId, familyUserId: userId, relationType: "member", createdAt: now },
          } },
        ],
      }));
    } catch (error) {
      const reasons = error.CancellationReasons || [];
      if (error.name === "TransactionCanceledException" && reasons[0]?.Code === "ConditionalCheckFailed") {
        throw new HttpError(404, "Invitation not found or expired");
      }
      throw error;
    }

    return jsonResponse(200, { message: "Family registration successful", familyUserId: inviterUserId }, event);
  } catch (error) {
    return errorResponse(error, "acceptInvitation", event);
  }
};

/**
 * 家族一覧を取得する。
 */
exports.getFamilies = async (event) => {
  try {
    const userId = await getUserId(event);

    const { Items: families } = await docClient.send(new QueryCommand({
      TableName: FAMILIES_TABLE(),
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": userId },
    }));

    // 家族のプロフィール情報を取得
    const familyMembers = await Promise.all((families || []).map(async (family) => {
      const { Item: user } = await docClient.send(new GetCommand({
        TableName: USERS_TABLE(),
        Key: { userId: family.familyUserId },
      }));
      return {
        userId: family.familyUserId,
        displayName: user?.displayName || "Unknown User",
        photoURL: user?.photoURL || null,
        email: user?.email || null,
      };
    }));

    return jsonResponse(200, familyMembers, event);
  } catch (error) {
    return errorResponse(error, "getFamilies", event);
  }
};

/**
 * 家族共有を解除する（issue #728）。双方向の2レコードを1トランザクションで
 * 削除する。条件式は付けないため、既に片方が無い場合や繰り返し呼んだ場合も
 * 成功（204）になる。どちらの当事者からでも解除できる。
 */
exports.removeFamily = async (event) => {
  try {
    const userId = await getUserId(event);
    if (userId === "test-user") {
      throw new HttpError(403, "Guest users cannot remove family members");
    }
    const familyUserId = event.pathParameters?.familyUserId;
    if (!familyUserId) {
      throw new HttpError(400, "familyUserId is required");
    }
    if (familyUserId === userId) {
      throw new HttpError(400, "You cannot remove yourself");
    }

    await docClient.send(new TransactWriteCommand({
      TransactItems: [
        { Delete: {
          TableName: FAMILIES_TABLE(),
          Key: { userId, familyUserId },
        } },
        { Delete: {
          TableName: FAMILIES_TABLE(),
          Key: { userId: familyUserId, familyUserId: userId },
        } },
      ],
    }));

    return jsonResponse(204, "", event);
  } catch (error) {
    return errorResponse(error, "removeFamily", event);
  }
};
