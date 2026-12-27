import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { checkClientErrorRateLimit, sourceIp } from './rate-limit';

const ddbMock = mockClient(DynamoDBDocumentClient);

describe('rate-limit（issue #734）', () => {
  beforeEach(() => {
    ddbMock.reset();
    vi.stubEnv('RATE_LIMIT_TABLE_NAME', 'rate-limit-table');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('上限内ならtrueを返し、IPと日付を含むキーで数える', async () => {
    ddbMock.on(UpdateCommand).resolves({});
    const event = {
      requestContext: { identity: { sourceIp: '203.0.113.1' } },
    };
    await expect(checkClientErrorRateLimit(event)).resolves.toBe(true);
    const calls = ddbMock.commandCalls(UpdateCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input.TableName).toBe('rate-limit-table');
    expect(calls[0].args[0].input.Key.key).toMatch(
      /^report-client-error#203\.0\.113\.1#\d{4}-\d{2}-\d{2}$/
    );
    expect(
      calls[0].args[0].input.ExpressionAttributeValues[':limit']
    ).toBe(100);
  });

  it('上限到達（条件不成立）ならfalseを返す', async () => {
    const error = new Error('conditional check failed');
    error.name = 'ConditionalCheckFailedException';
    ddbMock.on(UpdateCommand).rejects(error);
    await expect(checkClientErrorRateLimit({})).resolves.toBe(false);
  });

  it('テーブル未設定・アクセス失敗時はfail-openでtrueを返す', async () => {
    vi.stubEnv('RATE_LIMIT_TABLE_NAME', '');
    await expect(checkClientErrorRateLimit({})).resolves.toBe(true);
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);

    vi.stubEnv('RATE_LIMIT_TABLE_NAME', 'rate-limit-table');
    ddbMock.on(UpdateCommand).rejects(new Error('dynamo down'));
    await expect(checkClientErrorRateLimit({})).resolves.toBe(true);
  });

  it('sourceIpはREST API・HTTP APIの両形式から取り出し、無ければunknown', () => {
    expect(
      sourceIp({ requestContext: { identity: { sourceIp: '203.0.113.2' } } })
    ).toBe('203.0.113.2');
    expect(
      sourceIp({ requestContext: { http: { sourceIp: '203.0.113.3' } } })
    ).toBe('203.0.113.3');
    expect(sourceIp({})).toBe('unknown');
  });
});
