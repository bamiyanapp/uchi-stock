import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { createInvitation, acceptInvitation, getFamilies, removeFamily } from './family-handler';

const ddbMock = mockClient(DynamoDBDocumentClient);

// 家族共有3関数のテスト（issue #737）。認証はNODE_ENV=test時の
// x-user-idフォールバックを使う。
describe('family-handler（issue #737）', () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE_NAME = 'users';
    process.env.FAMILIES_TABLE_NAME = 'families';
    process.env.INVITATIONS_TABLE_NAME = 'invitations';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  const event = (userId, body) => ({
    headers: { 'x-user-id': userId },
    body: body ? JSON.stringify(body) : undefined,
  });

  it('createInvitation: 招待トークンを保存して201を返す', async () => {
    ddbMock.on(PutCommand).resolves({});
    const result = await createInvitation(event('user-1'));
    expect(result.statusCode).toBe(201);
    const body = JSON.parse(result.body);
    expect(body.invitationToken).toBeTruthy();
    const put = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    expect(put.TableName).toBe('invitations');
    expect(put.Item.inviterUserId).toBe('user-1');
    expect(put.Item.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('acceptInvitation: 双方向の家族関係を登録し、招待を削除する', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: {
        invitationToken: 'tok',
        inviterUserId: 'user-1',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    });
    ddbMock.on(TransactWriteCommand).resolves({});
    const result = await acceptInvitation(event('user-2', { invitationToken: 'tok' }));
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).familyUserId).toBe('user-1');
    // 招待削除＋双方向Putは1トランザクションで行う（issue #722）
    const transactItems = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
    expect(transactItems).toHaveLength(3);
    expect(transactItems[0].Delete.Key).toEqual({ invitationToken: 'tok' });
    expect(transactItems.slice(1).map((item) => item.Put.Item)).toEqual([
      expect.objectContaining({ userId: 'user-2', familyUserId: 'user-1' }),
      expect.objectContaining({ userId: 'user-1', familyUserId: 'user-2' }),
    ]);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('acceptInvitation: 招待が無ければ404', async () => {
    ddbMock.on(GetCommand).resolves({});
    const result = await acceptInvitation(event('user-2', { invitationToken: 'missing' }));
    expect(result.statusCode).toBe(404);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('acceptInvitation: 自分自身の招待は400', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: { invitationToken: 'tok', inviterUserId: 'user-1', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    });
    const result = await acceptInvitation(event('user-1', { invitationToken: 'tok' }));
    expect(result.statusCode).toBe(400);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it.each([
    ['未指定', {}],
    ['空文字', { invitationToken: '' }],
    ['数値', { invitationToken: 123 }],
    ['オブジェクト', { invitationToken: { token: 'tok' } }],
    ['101文字', { invitationToken: 'a'.repeat(101) }],
  ])('acceptInvitation: トークンが%sの場合は400で、DynamoDBを呼ばない (issue #718)', async (_label, body) => {
    const result = await acceptInvitation(event('user-2', body));
    expect(result.statusCode).toBe(400);
    expect(ddbMock.calls()).toHaveLength(0);
  });

  it('getFamilies: 家族のプロフィールを返す（未登録はUnknown User）', async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [{ userId: 'user-1', familyUserId: 'user-2' }, { userId: 'user-1', familyUserId: 'user-3' }],
    });
    ddbMock
      .on(GetCommand, { TableName: 'users', Key: { userId: 'user-2' } })
      .resolves({ Item: { userId: 'user-2', displayName: '家族', email: 'f@example.com' } });
    ddbMock
      .on(GetCommand, { TableName: 'users', Key: { userId: 'user-3' } })
      .resolves({});
    const result = await getFamilies(event('user-1'));
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual([
      { userId: 'user-2', displayName: '家族', photoURL: null, email: 'f@example.com' },
      { userId: 'user-3', displayName: 'Unknown User', photoURL: null, email: null },
    ]);
  });

  // issue #728: 家族共有の解除
  it('removeFamily: 双方向の2件を1トランザクションで削除し204を返す', async () => {
    ddbMock.on(TransactWriteCommand).resolves({});
    const result = await removeFamily({
      headers: { 'x-user-id': 'user-1' },
      pathParameters: { familyUserId: 'user-2' },
    });
    expect(result.statusCode).toBe(204);
    const items = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
    expect(items.map((item) => item.Delete.Key)).toEqual([
      { userId: 'user-1', familyUserId: 'user-2' },
      { userId: 'user-2', familyUserId: 'user-1' },
    ]);
    expect(items.every((item) => item.Delete.TableName === 'families')).toBe(true);
  });

  it('removeFamily: test-userは403で削除しない', async () => {
    ddbMock.on(TransactWriteCommand).resolves({});
    const result = await removeFamily({
      headers: { 'x-user-id': 'test-user' },
      pathParameters: { familyUserId: 'user-2' },
    });
    expect(result.statusCode).toBe(403);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(0);
  });

  it('removeFamily: 自分自身の指定は400', async () => {
    const result = await removeFamily({
      headers: { 'x-user-id': 'user-1' },
      pathParameters: { familyUserId: 'user-1' },
    });
    expect(result.statusCode).toBe(400);
  });
});
