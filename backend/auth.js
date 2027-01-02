const { GetCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const firebaseApp = require('firebase-admin/app');
const firebaseAuth = require('firebase-admin/auth');
const { docClient, USERS_TABLE, FAMILIES_TABLE } = require("./db-client");
const { HttpError } = require("./http-helpers");

// Firebase Admin SDKの初期化
if (!firebaseApp.getApps().length) {
  try {
    let saValue = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (saValue && !saValue.trim().startsWith('{')) {
      try {
        const decoded = Buffer.from(saValue, 'base64').toString('utf-8');
        if (decoded.trim().startsWith('{')) {
          saValue = decoded;
          console.log('[FirebaseInit] Service Account decoded from Base64');
        }
      } catch {
        console.warn('[FirebaseInit] Failed to decode potential Base64 Service Account');
      }
    }

    const serviceAccount = saValue ? JSON.parse(saValue) : null;

    if (serviceAccount) {
      firebaseApp.initializeApp({
        credential: firebaseApp.cert(serviceAccount)
      });
      console.log('[FirebaseInit] Firebase Admin initialized successfully');
    } else {
      console.warn('[FirebaseInit] FIREBASE_SERVICE_ACCOUNT environment variable is not set or empty.');
    }
  } catch (error) {
    console.error('[FirebaseInit] Failed to initialize Firebase Admin:', error.message);
  }
}

const verifyFirebaseToken = async (token) => {
  if (!firebaseApp.getApps().length) {
    throw new Error('Firebase Admin not initialized');
  }
  try {
    const decodedToken = await firebaseAuth.getAuth().verifyIdToken(token);
    return {
      userId: decodedToken.uid,
      email: decodedToken.email,
      displayName: decodedToken.name,
      photoURL: decodedToken.picture
    };
  } catch (error) {
    console.error('[verifyFirebaseToken] Error:', error.message);
    throw error;
  }
};

/**
 * ユーザー情報を同期する。
 * 認証済みリクエストのたびに無条件で書き込むと、表示だけでも書き込みが発生する。
 * プロフィールが変わった場合、または前回同期から24時間以上経った場合だけ、
 * 条件付き更新で書き込む（issue #740）。条件不成立は正常として無視する。
 */
const syncUserInfo = async (userInfo) => {
  if (!userInfo || !userInfo.userId) return;

  const now = new Date();
  const staleBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  try {
    await docClient.send(new UpdateCommand({
      TableName: USERS_TABLE(),
      Key: { userId: userInfo.userId },
      UpdateExpression:
        'SET email = :email, displayName = :displayName, photoURL = :photoURL, updatedAt = :updatedAt',
      ConditionExpression: [
        'attribute_not_exists(userId)',
        'attribute_not_exists(email)',
        'email <> :email',
        'attribute_not_exists(displayName)',
        'displayName <> :displayName',
        'attribute_not_exists(photoURL)',
        'photoURL <> :photoURL',
        'attribute_not_exists(updatedAt)',
        'updatedAt < :staleBefore',
      ].join(' OR '),
      ExpressionAttributeValues: {
        ':email': userInfo.email ?? null,
        ':displayName': userInfo.displayName ?? null,
        ':photoURL': userInfo.photoURL ?? null,
        ':updatedAt': now.toISOString(),
        ':staleBefore': staleBefore,
      },
    }));
    console.log(`[syncUserInfo] User synced: ${userInfo.userId} (${userInfo.email || 'N/A'})`);
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') {
      // プロフィール不変かつ24時間以内の再同期。書き込み不要のため正常終了する
      return;
    }
    console.error(`[syncUserInfo] Failed to sync user info for ${userInfo.userId}:`, error.message);
    // ユーザー同期の失敗はAPI全体の失敗とはしない（可用性優先）
  }
};

/**
 * Bearer token を検証し、成功時はuserIdを返す。token自体が不正・未検証の場合はnullを返す
 * （呼び出し側で他の認証経路へフォールバックするため）。検証自体が失敗した場合はHttpErrorを投げる。
 */
const resolveUserIdFromBearerToken = async (token) => {
  try {
    const userInfo = await verifyFirebaseToken(token);
    if (userInfo && userInfo.userId) {
      await syncUserInfo(userInfo);
      return userInfo.userId;
    }
    return null;
  } catch (error) {
    // 内部の例外文やサーバー設定の状態は応答へ出さず、ログにのみ残す（issue #731）
    console.error('[resolveUserIdFromBearerToken] Token verification failed:', error.message);
    throw new HttpError(401, "Invalid Token", "Token verification failed");
  }
};

// 認証なしで使える、デモ画面用の共有ユーザー
const DEMO_USER_ID = 'test-user';

// 開発・テスト用の簡易認証を許可する環境か。本番（Lambda）ではfalseになる
const isInsecureAuthAllowed = () =>
  process.env.ALLOW_INSECURE_USER_ID === 'true' || process.env.NODE_ENV === 'test';

/**
 * デモ用の共有ユーザーは閲覧専用にする（issue #730）。誰でも認証なしで使えるため、
 * 書き込みを許すと全訪問者に見える内容を書き換えられる。
 * 書き込み系ハンドラは、ユーザーIDの解決直後に呼ぶ。
 */
const assertNotDemoUser = (userId) => {
  if (userId === DEMO_USER_ID && !isInsecureAuthAllowed()) {
    throw new HttpError(403, "Demo mode is read-only");
  }
};

const getUserId = async (event) => {
  if (!event || !event.headers) {
    throw new HttpError(401, "Missing headers");
  }

  const normalizedHeaders = Object.keys(event.headers).reduce((acc, key) => {
    acc[key.toLowerCase()] = event.headers[key];
    return acc;
  }, {});

  const authHeader = normalizedHeaders["authorization"];
  const xUserIdHeader = normalizedHeaders["x-user-id"];

  // 1. Authorization header (Bearer token) を確認
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.split(" ")[1];
    if (token && token !== "null" && token !== "undefined") {
      const userId = await resolveUserIdFromBearerToken(token);
      if (userId) {
        return userId;
      }
    }
  }

  // 2. テストユーザーの場合は認証なしで許可
  if (xUserIdHeader === DEMO_USER_ID) {
    return DEMO_USER_ID;
  }

  // 3. 開発・テスト用: x-user-idヘッダーによるフォールバック
  if (isInsecureAuthAllowed()) {
     return xUserIdHeader || "default-user";
  }

  // 認証失敗。detailは固定文にする（issue #731）
  const detail = authHeader ? "Token verification failed" : "Authorization header is missing";
  throw new HttpError(401, "Unauthorized", detail);
};

/**
 * 指定されたユーザーがターゲットユーザーの家族かどうかを検証する。
 */
const checkFamilyPermission = async (userId, targetUserId) => {
  if (userId === targetUserId) return true;
  if (userId === DEMO_USER_ID) return false;

  try {
    const { Item } = await docClient.send(new GetCommand({
      TableName: FAMILIES_TABLE(),
      Key: { userId, familyUserId: targetUserId }
    }));
    return !!Item;
  } catch (error) {
    console.error(`[checkFamilyPermission] Error:`, error.message);
    return false;
  }
};

/**
 * クエリパラメータの`userId`を対象ユーザーとして解決し、家族権限を検証する。
 * 権限が無い場合はHttpError(403)を投げる。
 */
const resolveAuthorizedTargetUserId = async (event, userId, errorMessage) => {
  const targetUserId = event.queryStringParameters?.userId || userId;
  const hasPermission = await checkFamilyPermission(userId, targetUserId);
  if (!hasPermission) {
    throw new HttpError(403, errorMessage);
  }
  return targetUserId;
};

module.exports = {
  verifyFirebaseToken,
  syncUserInfo,
  getUserId,
  assertNotDemoUser,
  checkFamilyPermission,
  resolveAuthorizedTargetUserId,
};
