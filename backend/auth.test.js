import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { syncUserInfo } from './auth';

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
