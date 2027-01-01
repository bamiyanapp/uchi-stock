import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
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
    ddbMock.on(TransactWriteCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({ Attributes: { userId: OWNER, itemId: ITEM, currentStock: 5 } });
    ddbMock.on(QueryCommand).resolves({ Items: [] });
  });

  const historyPut = () => {
    const transact = ddbMock.commandCalls(TransactWriteCommand)
      .map((c) => c.args[0].input.TransactItems[0].Put)
      .find((i) => i.TableName === 'history');
    if (transact) return transact;
    return ddbMock.commandCalls(PutCommand).map((c) => c.args[0].input).find((i) => i.TableName === 'history');
  };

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

  it('updateItem: 在庫数直接修正の履歴のuserIdは所有者、actorUserIdは操作者', async () => {
    const res = await updateItem(event({ currentStock: 7 }));
    expect(res.statusCode).toBe(200);
    expect(historyPut().Item).toMatchObject({
      userId: OWNER, actorUserId: ACTOR, type: 'update', newStock: 7,
    });
  });

  it('updateItem: 品目名だけの変更では履歴を書かない (issue #729)', async () => {
    const res = await updateItem(event({ name: '新しい名前' }));
    expect(res.statusCode).toBe(200);
    expect(historyPut()).toBeUndefined();
  });

  it('getConsumptionHistory: 家族の呼び出しでも所有者で絞り込む', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: OWNER, actorUserId: ACTOR, itemId: ITEM }] });
    const res = await getConsumptionHistory(event());
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)[0]).toMatchObject({ userId: OWNER, actorUserId: ACTOR });
    const q = ddbMock.commandCalls(QueryCommand)[0].args[0].input;
    expect(q.ExpressionAttributeValues[':userId']).toBe(OWNER);
  });

  // 書き込んだ履歴を保持し、読み取り側の絞り込み（itemId・userId）を再現して、
  // 記録から参照までを通して確認する。
  describe('記録した履歴の参照', () => {
    let stored;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2027-01-11T00:00:00.000Z'));
      stored = [];
      ddbMock.on(TransactWriteCommand).callsFake((input) => {
        stored.push(input.TransactItems[0].Put.Item);
        return {};
      });
      ddbMock.on(QueryCommand, { TableName: 'history' }).callsFake((input) => {
        const values = input.ExpressionAttributeValues;
        return {
          Items: stored.filter(
            (h) => h.itemId === values[':itemId'] && h.userId === values[':userId']),
        };
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const ownerEvent = () => ({
      headers: { 'x-user-id': OWNER },
      pathParameters: { itemId: ITEM },
    });

    it.each([
      ['addStock', addStock, 'purchase'],
      ['consumeStock', consumeStock, 'consumption'],
    ])('%s の記録は、所有者・家族どちらの履歴取得にも含まれる', async (_name, handler, type) => {
      await handler(event({ quantity: 1 }));

      for (const caller of [ownerEvent(), event()]) {
        const res = await getConsumptionHistory(caller);
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toEqual([
          expect.objectContaining({ userId: OWNER, actorUserId: ACTOR, type }),
        ]);
      }
    });

    it('consumeStock の消費ペース再計算に、家族が記録した履歴が含まれる', async () => {
      await addStock(event({ quantity: 10, date: '2027-01-01T00:00:00.000Z' }));
      await consumeStock(event({ quantity: 5, date: '2027-01-06T00:00:00.000Z' }));
      await consumeStock(event({ quantity: 1 }));

      // 観測開始（1/1の購入）から10日間で 5 + 1 個を消費
      const lastUpdate = ddbMock.commandCalls(TransactWriteCommand).at(-1)
        .args[0].input.TransactItems[1].Update;
      expect(lastUpdate.ExpressionAttributeValues[':rate']).toBeCloseTo(0.6);
    });
  });
});
