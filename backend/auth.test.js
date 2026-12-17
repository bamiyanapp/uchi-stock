import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, UpdateCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { syncUserInfo, getUserId, checkFamilyPermission, resolveAuthorizedTargetUserId } from './auth';

const ddbMock = mockClient(DynamoDBDocumentClient);

describe('syncUserInfo（issue #740）', () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE_NAME = 'uchi-stock-app-users';
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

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
    expect(input.TableName).toBe('uchi-stock-app-users');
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
  beforeEach(() => {
    ddbMock.reset();
    process.env.FAMILIES_TABLE_NAME = 'families';
    delete process.env.ALLOW_INSECURE_USER_ID;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('headersが無ければ401', async () => {
    await expect(getUserId({})).rejects.toMatchObject({ statusCode: 401 });
    await expect(getUserId(null)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('x-user-id: test-user は認証なしで通る', async () => {
    await expect(getUserId({ headers: { 'x-user-id': 'test-user' } })).resolves.toBe('test-user');
  });

  it('NODE_ENV=test ではx-user-idフォールバックが効く', async () => {
    expect(process.env.NODE_ENV).toBe('test');
    await expect(getUserId({ headers: { 'X-User-Id': 'user-9' } })).resolves.toBe('user-9');
  });

  it('本番相当（test以外・ALLOW_INSECURE_USER_ID無し）では401', async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(getUserId({ headers: { 'x-user-id': 'user-9' } })).rejects.toMatchObject({
        statusCode: 401,
      });
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('ALLOW_INSECURE_USER_ID=true ならx-user-idを許可する', async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_INSECURE_USER_ID = 'true';
    try {
      await expect(getUserId({ headers: { 'x-user-id': 'user-9' } })).resolves.toBe('user-9');
    } finally {
      process.env.NODE_ENV = original;
      delete process.env.ALLOW_INSECURE_USER_ID;
    }
  });

  it('不正なBearerトークンは401（内部文言をdetailへ出さない）', async () => {
    await expect(
      getUserId({ headers: { authorization: 'Bearer invalid-token' } })
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe('checkFamilyPermission / resolveAuthorizedTargetUserId（issue #737）', () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.FAMILIES_TABLE_NAME = 'families';
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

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
