import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createRequire } from 'node:module';
import * as handler from './handler';

// 各ハンドラーの応答ボディに、サーバー内部の情報が出ないことを固定する（issue #731）。
// firebase-adminのgetterをspyOnで差し替える理由はtest-helpers.jsを参照
const requireCjs = createRequire(import.meta.url);
const firebaseApp = requireCjs('firebase-admin/app');
const firebaseAuth = requireCjs('firebase-admin/auth');

const ddbMock = mockClient(DynamoDBDocumentClient);

beforeEach(() => {
  ddbMock.reset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('DynamoDBが例外を投げたときの応答（issue #731）', () => {
  const DYNAMO_MESSAGE =
    'User is not authorized to perform dynamodb:Query on arn:aws:dynamodb:ap-northeast-1:123456789012:table/secret-table';
  const event = (body) => ({
    headers: { 'x-user-id': 'user-1' },
    pathParameters: { itemId: 'item-1', token: 'token-1', familyUserId: 'user-2' },
    body: JSON.stringify(body ?? {}),
  });

  it.each([
    ['createItem', { name: '品目', unit: '個' }],
    ['getItems'],
    ['getItem'],
    ['updateItem', { name: '品目' }],
    ['deleteItem'],
    ['addStock', { quantity: 1 }],
    ['consumeStock', { quantity: 1 }],
    ['getConsumptionHistory'],
    ['getEstimatedDepletionDate'],
    ['createInvitation'],
    ['getInvitation'],
    ['acceptInvitation', { invitationToken: 'token-1' }],
    ['getFamilies'],
    ['removeFamily'],
  ])('%s は固定文だけを返し、例外文はログにのみ出す', async (name, body) => {
    // 旧実装がstackを返していたNODE_ENV=developmentでも、応答が変わらないことを確認する
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('ALLOW_INSECURE_USER_ID', 'true');
    const dynamoError = new Error(DYNAMO_MESSAGE);
    ddbMock.onAnyCommand().rejects(dynamoError);

    const result = await handler[name](event(body));

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body)).toEqual({ message: 'Internal Server Error' });
    expect(console.error).toHaveBeenCalledWith(`[errorResponse] ${name}:`, dynamoError);
  });
});

describe('トークン検証に失敗したときの応答（issue #731）', () => {
  const event = { headers: { Authorization: 'Bearer invalid-token' } };
  const expectedBody = { message: 'Invalid Token', detail: 'Token verification failed' };

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ALLOW_INSECURE_USER_ID', 'false');
  });

  it('不正トークン: Firebaseの例外文を含めず、ログにのみ出す', async () => {
    const firebaseMessage = 'Decoding Firebase ID token failed. Make sure you passed the entire string JWT';
    vi.spyOn(firebaseApp, 'getApps', 'get').mockReturnValue(() => [{ name: 'mock-app' }]);
    vi.spyOn(firebaseAuth, 'getAuth', 'get').mockReturnValue(() => ({
      verifyIdToken: vi.fn().mockRejectedValue(new Error(firebaseMessage)),
    }));

    const result = await handler.getItems(event);

    expect(result.statusCode).toBe(401);
    expect(JSON.parse(result.body)).toEqual(expectedBody);
    expect(console.error).toHaveBeenCalledWith(expect.any(String), firebaseMessage);
  });

  it('サービスアカウント未設定: 設定状態や環境変数名を含めない', async () => {
    vi.spyOn(firebaseApp, 'getApps', 'get').mockReturnValue(() => []);

    const result = await handler.getItems(event);

    expect(result.statusCode).toBe(401);
    expect(JSON.parse(result.body)).toEqual(expectedBody);
    expect(result.body).not.toMatch(/FIREBASE_SERVICE_ACCOUNT|Firebase|initialized/i);
  });
});
