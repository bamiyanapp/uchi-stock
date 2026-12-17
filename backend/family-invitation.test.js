import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createInvitation, acceptInvitation, getInvitation } from './family-handler';

// issue #722: 招待の期限検証・原子的な受諾・ゲスト拒否。
const ddbMock = mockClient(DynamoDBDocumentClient);
vi.spyOn(console, 'error').mockImplementation(() => {});

const nowSec = () => Math.floor(Date.now() / 1000);
const acceptEvent = (userId = 'me') => ({
  headers: { 'x-user-id': userId },
  body: JSON.stringify({ invitationToken: 'token-1' }),
});

describe('招待の期限・原子性 (issue #722)', () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.FAMILIES_TABLE_NAME = 'families';
    process.env.INVITATIONS_TABLE_NAME = 'invitations';
    process.env.USERS_TABLE_NAME = 'users';
  });

  it('期限切れの招待は404で、書き込みが起きない', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { invitationToken: 'token-1', inviterUserId: 'inviter', expiresAt: nowSec() - 1 } });
    const res = await acceptInvitation(acceptEvent());
    expect(res.statusCode).toBe(404);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(0);
  });

  it('正常系は招待削除＋双方向Putの3操作を1トランザクションで行う', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { invitationToken: 'token-1', inviterUserId: 'inviter', expiresAt: nowSec() + 3600 } });
    ddbMock.on(TransactWriteCommand).resolves({});
    const res = await acceptInvitation(acceptEvent());
    expect(res.statusCode).toBe(200);
    const items = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
    expect(items).toHaveLength(3);
    expect(items[0].Delete.ConditionExpression).toContain('expiresAt > :now');
    expect(items[1].Put.Item).toMatchObject({ userId: 'me', familyUserId: 'inviter' });
    expect(items[2].Put.Item).toMatchObject({ userId: 'inviter', familyUserId: 'me' });
  });

  it('条件不成立（使用済み・競合）は404', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { invitationToken: 'token-1', inviterUserId: 'inviter', expiresAt: nowSec() + 3600 } });
    const err = new Error('canceled');
    err.name = 'TransactionCanceledException';
    err.CancellationReasons = [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }, { Code: 'None' }];
    ddbMock.on(TransactWriteCommand).rejects(err);
    const res = await acceptInvitation(acceptEvent());
    expect(res.statusCode).toBe(404);
  });

  it('test-userの発行・受諾は403', async () => {
    ddbMock.on(PutCommand).resolves({});
    const created = await createInvitation({ headers: { 'x-user-id': 'test-user' } });
    expect(created.statusCode).toBe(403);
    const accepted = await acceptInvitation(acceptEvent('test-user'));
    expect(accepted.statusCode).toBe(403);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('getInvitationは招待者を表示用に返し、メールアドレスを含めない (issue #727)', async () => {
    ddbMock.on(GetCommand).callsFake(async (input) =>
      input.TableName === 'invitations'
        ? { Item: { invitationToken: 'token-1', inviterUserId: 'inviter', expiresAt: nowSec() + 3600 } }
        : { Item: { userId: 'inviter', displayName: '招待者', photoURL: 'https://example.com/p.png', email: 'inviter@example.com' } }
    );
    const res = await getInvitation({ headers: { 'x-user-id': 'me' }, pathParameters: { token: 'token-1' } });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      inviterDisplayName: '招待者',
      inviterPhotoURL: 'https://example.com/p.png',
      isOwnInvitation: false,
    });
    expect(body).not.toHaveProperty('email');
    expect(res.body).not.toContain('inviter@example.com');
  });

  it('getInvitationは自分の招待をisOwnInvitationで示す', async () => {
    ddbMock.on(GetCommand).callsFake(async (input) =>
      input.TableName === 'invitations'
        ? { Item: { invitationToken: 'token-1', inviterUserId: 'me', expiresAt: nowSec() + 3600 } }
        : { Item: { userId: 'me', displayName: '自分' } }
    );
    const res = await getInvitation({ headers: { 'x-user-id': 'me' }, pathParameters: { token: 'token-1' } });
    expect(JSON.parse(res.body).isOwnInvitation).toBe(true);
  });

  it('getInvitationは不存在・期限切れで404、test-userで403', async () => {
    ddbMock.on(GetCommand).resolves({});
    const missing = await getInvitation({ headers: { 'x-user-id': 'me' }, pathParameters: { token: 'token-1' } });
    expect(missing.statusCode).toBe(404);
    ddbMock.on(GetCommand).resolves({ Item: { invitationToken: 'token-1', inviterUserId: 'inviter', expiresAt: nowSec() - 1 } });
    const expired = await getInvitation({ headers: { 'x-user-id': 'me' }, pathParameters: { token: 'token-1' } });
    expect(expired.statusCode).toBe(404);
    const guest = await getInvitation({ headers: { 'x-user-id': 'test-user' }, pathParameters: { token: 'token-1' } });
    expect(guest.statusCode).toBe(403);
  });
});
