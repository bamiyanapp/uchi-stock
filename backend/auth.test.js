import { describe, it, expect, vi } from 'vitest';
import { PutCommand, UpdateCommand, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { syncUserInfo, getUserId, checkFamilyPermission, resolveAuthorizedTargetUserId } from './auth';
import {
  createItem,
  updateItem,
  deleteItem,
  addStock,
  consumeStock,
  getItems,
  getItem,
  getConsumptionHistory,
  getEstimatedDepletionDate,
} from './handler';
import { ddbMock, setupHandlerTest, buildEvent, useProductionAuth, mockFirebaseAuth, USERS_TABLE } from './test-helpers';

setupHandlerTest();

describe('syncUserInfo（issue #740）', () => {
  it('無条件のPutではなく、プロフィール変更か24時間経過を条件にしたUpdateを送る', async () => {
    ddbMock.on(UpdateCommand).resolves({});

    await syncUserInfo({
      userId: 'user-1',
      email: 'user@example.com',
      displayName: '利用者',
      photoURL: 'https://example.com/photo.png',
    });

    const calls = ddbMock.commandCalls(UpdateCommand);
    expect(calls).toHaveLength(1);
    const input = calls[0].args[0].input;
    expect(input.TableName).toBe(USERS_TABLE);
    expect(input.Key).toEqual({ userId: 'user-1' });
    expect(input.ConditionExpression).toContain('email <> :email');
    expect(input.ConditionExpression).toContain('displayName <> :displayName');
    expect(input.ConditionExpression).toContain('photoURL <> :photoURL');
    expect(input.ConditionExpression).toContain('updatedAt < :staleBefore');
    expect(input.ExpressionAttributeValues[':email']).toBe('user@example.com');
  });

  it('プロフィールが変わらない2回目の同期は条件不成立となり、エラーにしない', async () => {
    const conditionalError = new Error('The conditional request failed');
    conditionalError.name = 'ConditionalCheckFailedException';
    ddbMock.on(UpdateCommand).rejects(conditionalError);

    await expect(
      syncUserInfo({ userId: 'user-1', email: 'user@example.com' })
    ).resolves.toBeUndefined();
    expect(console.error).not.toHaveBeenCalledWith(
      expect.stringContaining('[syncUserInfo] Failed'),
      expect.anything()
    );
  });

  it('userIdが無ければ書き込まない', async () => {
    await syncUserInfo({ email: 'user@example.com' });
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });
});

// 認可経路のテスト（issue #737）
describe('getUserId（issue #737）', () => {
  it('headersが無ければ401', async () => {
    await expect(getUserId({})).rejects.toMatchObject({ statusCode: 401 });
    await expect(getUserId(null)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('NODE_ENV=test ではx-user-idフォールバックが効く', async () => {
    expect(process.env.NODE_ENV).toBe('test');
    await expect(getUserId({ headers: { 'X-User-Id': 'user-9' } })).resolves.toBe('user-9');
  });

  describe('本番の認証条件（NODE_ENV=production・ALLOW_INSECURE_USER_ID=false）', () => {
    const decodedToken = {
      uid: 'uid123',
      email: 'test@example.com',
      name: 'Test User',
      picture: 'https://example.com/photo.jpg',
    };

    it('有効なBearerトークンならuidを返し、x-user-idは無視する', async () => {
      useProductionAuth();
      const verifyIdToken = vi.fn().mockResolvedValue(decodedToken);
      mockFirebaseAuth(verifyIdToken);
      ddbMock.on(UpdateCommand).resolves({});

      await expect(
        getUserId({ headers: { Authorization: 'Bearer valid-token', 'x-user-id': 'someone-else' } })
      ).resolves.toBe('uid123');
      expect(verifyIdToken).toHaveBeenCalledWith('valid-token');
    });

    it('無効なBearerトークンは401で、x-user-idへフォールバックしない', async () => {
      useProductionAuth();
      mockFirebaseAuth(vi.fn().mockRejectedValue(new Error('auth/id-token-expired')));

      await expect(
        getUserId({ headers: { authorization: 'Bearer invalid-token', 'x-user-id': 'test-user' } })
      ).rejects.toMatchObject({ statusCode: 401, message: 'Invalid Token', detail: 'Token verification failed' });
    });

    it('Firebase Adminが未初期化なら、Bearerトークンは401', async () => {
      useProductionAuth();
      await expect(
        getUserId({ headers: { authorization: 'Bearer some-token' } })
      ).rejects.toMatchObject({ statusCode: 401 });
    });

    it.each([
      ['ヘッダー無し', {}, 'Authorization header is missing'],
      ['x-user-idだけ', { 'x-user-id': 'user-9' }, 'Authorization header is missing'],
      ['トークンがnullの文字列', { authorization: 'Bearer null' }, 'Token verification failed'],
    ])('%sは401', async (_label, headers, detail) => {
      useProductionAuth();
      await expect(getUserId({ headers })).rejects.toMatchObject({ statusCode: 401, detail });
    });

    it('x-user-id: test-user は認証なしで通る', async () => {
      useProductionAuth();
      await expect(getUserId({ headers: { 'x-user-id': 'test-user' } })).resolves.toBe('test-user');
    });

    it('ALLOW_INSECURE_USER_ID=true ならx-user-idを許可する', async () => {
      useProductionAuth();
      vi.stubEnv('ALLOW_INSECURE_USER_ID', 'true');
      await expect(getUserId({ headers: { 'x-user-id': 'user-9' } })).resolves.toBe('user-9');
    });

    describe('ハンドラー経由（createItem）', () => {
      const body = { name: 'Test Item', unit: 'pcs' };

      it.each([
        ['x-user-idだけ', { 'x-user-id': 'other-user' }],
        ['ヘッダー無し', {}],
      ])('%sは401を返し、書き込まない', async (_label, headers) => {
        useProductionAuth();
        const result = await createItem({ headers, body: JSON.stringify(body) });
        expect(result.statusCode).toBe(401);
        expect(JSON.parse(result.body).detail).toBe('Authorization header is missing');
        expect(ddbMock.calls()).toHaveLength(0);
      });

      it('should sync user info when Authorization header is present', async () => {
        useProductionAuth();
        mockFirebaseAuth(vi.fn().mockResolvedValue(decodedToken));
        ddbMock.on(PutCommand).resolves({});
        ddbMock.on(UpdateCommand).resolves({});

        const result = await createItem({
          headers: { Authorization: 'Bearer mock-token' },
          body: JSON.stringify(body),
        });

        expect(result.statusCode).toBe(201);
        expect(JSON.parse(result.body).userId).toBe('uid123');
        // users テーブルへの条件付きUpdateCommandが呼ばれたか確認（issue #740）
        const [userSyncCall] = ddbMock.commandCalls(UpdateCommand, { TableName: USERS_TABLE });
        expect(userSyncCall.args[0].input.Key).toEqual({ userId: 'uid123' });
        expect(userSyncCall.args[0].input.ExpressionAttributeValues).toMatchObject({
          ':email': 'test@example.com',
          ':displayName': 'Test User',
          ':photoURL': 'https://example.com/photo.jpg',
        });
      });
    });
  });
});

// デモ画面の共有データは閲覧専用にする（issue #730）
describe('test-userは閲覧専用（issue #730）', () => {
  const writeRequests = [
    ['createItem', createItem, { name: 'Test Item', unit: 'pcs' }],
    ['updateItem', updateItem, { name: 'Renamed' }],
    ['deleteItem', deleteItem, undefined],
    ['addStock', addStock, { quantity: 1 }],
    ['consumeStock', consumeStock, { quantity: 1 }],
  ];

  it.each(writeRequests)('本番の認証条件では%sは403で、DynamoDBを呼ばない', async (_name, handler, body) => {
    useProductionAuth();

    const result = await handler(buildEvent({ body }));

    expect(result.statusCode).toBe(403);
    expect(JSON.parse(result.body).message).toBe('Demo mode is read-only');
    expect(ddbMock.calls()).toHaveLength(0);
  });

  it.each([
    ['getItems', getItems],
    ['getItem', getItem],
    ['getConsumptionHistory', getConsumptionHistory],
    ['getEstimatedDepletionDate', getEstimatedDepletionDate],
  ])('本番の認証条件でも%sは200', async (_name, handler) => {
    useProductionAuth();
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'test-user', itemId: 'item-1', currentStock: 1 } });

    const result = await handler(buildEvent());

    expect(result.statusCode).toBe(200);
  });

  it.each([
    ['NODE_ENV=test', () => {}],
    ['ALLOW_INSECURE_USER_ID=true', () => {
      useProductionAuth();
      vi.stubEnv('ALLOW_INSECURE_USER_ID', 'true');
    }],
  ])('%sでは書き込みを拒否しない（単体テスト・ローカル開発用）', async (_label, setupEnv) => {
    setupEnv();
    ddbMock.on(PutCommand).resolves({});

    const result = await createItem(buildEvent({ body: { name: 'Test Item', unit: 'pcs' } }));

    expect(result.statusCode).toBe(201);
  });
});

describe('checkFamilyPermission / resolveAuthorizedTargetUserId（issue #737）', () => {
  it('本人は常に許可（DBを引かない）', async () => {
    await expect(checkFamilyPermission('user-1', 'user-1')).resolves.toBe(true);
    expect(ddbMock.commandCalls(GetCommand)).toHaveLength(0);
  });

  it('test-userは他人の在庫へアクセスできない', async () => {
    await expect(checkFamilyPermission('test-user', 'user-1')).resolves.toBe(false);
  });

  it('家族関係があれば許可、無ければ不許可', async () => {
    ddbMock.on(GetCommand).resolvesOnce({ Item: { userId: 'user-1', familyUserId: 'user-2' } });
    await expect(checkFamilyPermission('user-1', 'user-2')).resolves.toBe(true);
    ddbMock.on(GetCommand).resolvesOnce({});
    await expect(checkFamilyPermission('user-1', 'user-3')).resolves.toBe(false);
  });

  it('DynamoDBエラー時は不許可（fail-closed）', async () => {
    ddbMock.on(GetCommand).rejects(new Error('boom'));
    await expect(checkFamilyPermission('user-1', 'user-2')).resolves.toBe(false);
  });

  it('resolveAuthorizedTargetUserId: 家族なら対象を返し、他人なら403', async () => {
    ddbMock.on(GetCommand).resolvesOnce({ Item: { userId: 'user-1', familyUserId: 'user-2' } });
    await expect(
      resolveAuthorizedTargetUserId({ queryStringParameters: { userId: 'user-2' } }, 'user-1', 'denied')
    ).resolves.toBe('user-2');
    ddbMock.on(GetCommand).resolvesOnce({});
    await expect(
      resolveAuthorizedTargetUserId({ queryStringParameters: { userId: 'user-3' } }, 'user-1', 'denied')
    ).rejects.toMatchObject({ statusCode: 403 });
    // userId未指定は本人
    await expect(resolveAuthorizedTargetUserId({}, 'user-1', 'denied')).resolves.toBe('user-1');
  });
});
