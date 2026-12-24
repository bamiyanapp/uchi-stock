import { beforeEach, afterEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createRequire } from 'node:module';
import crypto from 'crypto';

// firebase-admin/app・firebase-admin/authはサブパスエクスポートのゲッター形式で
// 公開されており、vi.mock()では本体側のrequire()に反映されないため、
// 実モジュールのgetter自体をvi.spyOnで差し替える
const requireCjs = createRequire(import.meta.url);
const firebaseApp = requireCjs('firebase-admin/app');
const firebaseAuth = requireCjs('firebase-admin/auth');

export const ITEMS_TABLE = 'uchi-stock-app-items';
export const HISTORY_TABLE = 'uchi-stock-app-stock-history';
export const USERS_TABLE = 'uchi-stock-app-users';
export const FAMILIES_TABLE = 'uchi-stock-app-families';
export const TEST_USER = 'test-user';

export const ddbMock = mockClient(DynamoDBDocumentClient);

/**
 * ハンドラーのテストに共通の前準備・後始末を登録する。
 * 日時は2023-01-01T12:00:00Z、crypto.randomUUIDは'mock-id'に固定する。
 */
export const setupHandlerTest = () => {
  beforeEach(() => {
    ddbMock.reset();
    vi.stubEnv('TABLE_NAME', ITEMS_TABLE);
    vi.stubEnv('STOCK_HISTORY_TABLE_NAME', HISTORY_TABLE);
    vi.stubEnv('USERS_TABLE_NAME', USERS_TABLE);
    vi.stubEnv('FAMILIES_TABLE_NAME', FAMILIES_TABLE);
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('mock-id');
    // テストログを汚さないようにする
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2023-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
};

/**
 * API Gatewayのイベントを組み立てる。認証はx-user-idヘッダーで行う。
 */
export const buildEvent = ({ userId = TEST_USER, itemId = 'item-1', query, body } = {}) => ({
  headers: { 'x-user-id': userId },
  pathParameters: { itemId },
  queryStringParameters: query,
  body: body === undefined ? undefined : JSON.stringify(body),
});

/**
 * 本番の認証条件へ切り替える。NODE_ENV=testのままだと、getUserIdが
 * x-user-idヘッダーを無条件に受け付けるため。setupHandlerTestの後始末で元に戻る。
 */
export const useProductionAuth = () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('ALLOW_INSECURE_USER_ID', 'false');
};

/**
 * Firebase Adminを初期化済みにし、トークン検証を差し替える。
 */
export const mockFirebaseAuth = (verifyIdToken) => {
  vi.spyOn(firebaseApp, 'getApps', 'get').mockReturnValue(() => [{ name: 'mock-app' }]);
  vi.spyOn(firebaseAuth, 'getAuth', 'get').mockReturnValue(() => ({ verifyIdToken }));
};
