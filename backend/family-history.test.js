import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { addStock, consumeStock, getConsumptionHistory } from './stock-handler';
import { updateItem } from './items-handler';

// issue #717: 家族（所有者以外）が記録した履歴は、userId=所有者・actorUserId=操作者で
// 保存され、所有者の履歴取得・消費ペース計算に含まれること。
const ddbMock = mockClient(DynamoDBDocumentClient);
vi.spyOn(console, 'error').mockImplementation(() => {});

const OWNER = 'owner-user';
const ACTOR = 'family-user';
const ITEM = 'item-1';

const event = (body) => ({
  headers: { 'x-user-id': ACTOR },
  pathParameters: { itemId: ITEM },
  queryStringParameters: { userId: OWNER },
  body: body ? JSON.stringify(body) : undefined,
});

describe('家族が記録した履歴の所有者・操作者 (issue #717)', () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.TABLE_NAME = 'items';
    process.env.STOCK_HISTORY_TABLE_NAME = 'history';
    process.env.FAMILIES_TABLE_NAME = 'families';
    // 家族関係あり
    ddbMock.on(GetCommand).resolves({ Item: { userId: ACTOR, familyUserId: OWNER } });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({ Attributes: { userId: OWNER, itemId: ITEM, currentStock: 5 } });
    ddbMock.on(QueryCommand).resolves({ Items: [] });
  });

  const historyPut = () =>
    ddbMock.commandCalls(PutCommand).map((c) => c.args[0].input).find((i) => i.TableName === 'history');

  it('addStock: 履歴のuserIdは所有者、actorUserIdは操作者', async () => {
    const res = await addStock(event({ quantity: 2 }));
    expect(res.statusCode).toBe(200);
    expect(historyPut().Item).toMatchObject({ userId: OWNER, actorUserId: ACTOR, type: 'purchase' });
  });

  it('consumeStock: 履歴のuserIdは所有者、actorUserIdは操作者で、ペース再計算は所有者で絞り込む', async () => {
    const res = await consumeStock(event({ quantity: 1 }));
    expect(res.statusCode).toBe(200);
    expect(historyPut().Item).toMatchObject({ userId: OWNER, actorUserId: ACTOR, type: 'consumption' });
    const historyQuery = ddbMock.commandCalls(QueryCommand).map((c) => c.args[0].input)
      .find((i) => i.TableName === 'history');
    expect(historyQuery.ExpressionAttributeValues[':userId']).toBe(OWNER);
  });

  it('updateItem: 履歴のuserIdは所有者、actorUserIdは操作者', async () => {
    const res = await updateItem(event({ name: '新しい名前' }));
    expect(res.statusCode).toBe(200);
    expect(historyPut().Item).toMatchObject({ userId: OWNER, actorUserId: ACTOR, type: 'update' });
  });

  it('getConsumptionHistory: 家族の呼び出しでも所有者で絞り込む', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: OWNER, actorUserId: ACTOR, itemId: ITEM }] });
    const res = await getConsumptionHistory(event());
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)[0]).toMatchObject({ userId: OWNER, actorUserId: ACTOR });
    const q = ddbMock.commandCalls(QueryCommand)[0].args[0].input;
    expect(q.ExpressionAttributeValues[':userId']).toBe(OWNER);
  });
});
