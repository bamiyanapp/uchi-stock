import { describe, it, expect, beforeEach } from 'vitest';
import { PutCommand, UpdateCommand, GetCommand, QueryCommand, DeleteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import * as handler from './handler';
import { ddbMock, setupHandlerTest, buildEvent, ITEMS_TABLE, HISTORY_TABLE, FAMILIES_TABLE, TEST_USER } from './test-helpers';

// ?userId=で他人の在庫を指定したときの認可を、ハンドラーごとに固定する（issue #737）
const OWNER = 'owner-user';
const ACTOR = 'family-user';
const item = { userId: OWNER, itemId: 'item-1', name: '米', currentStock: 5, averageConsumptionRate: 1, createdAt: '2022-12-20T12:00:00Z' };

const setFamilyRelation = (exists) => ddbMock.on(GetCommand, { TableName: FAMILIES_TABLE })
  .resolves(exists ? { Item: { userId: ACTOR, familyUserId: OWNER } } : {});

// 家族関係の確認を除く全操作から、対象にした利用者のIDを取り出す
const accessedUserIds = () => ddbMock.calls()
  .map((call) => call.args[0].input)
  .filter((input) => input.TableName !== FAMILIES_TABLE)
  .flatMap((input) => (input.TransactItems
    ? input.TransactItems.map((entry) => entry.Put ?? entry.Update)
    : [input]))
  .map((input) => input.Key?.userId ?? input.Item?.userId ?? input.ExpressionAttributeValues[':userId']);

describe('家族の在庫への認可（?userId=）', () => {
  setupHandlerTest();

  beforeEach(() => {
    ddbMock.on(GetCommand, { TableName: ITEMS_TABLE }).resolves({ Item: item });
    ddbMock.on(QueryCommand, { TableName: ITEMS_TABLE }).resolves({ Items: [item] });
    ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({ Items: [] });
    ddbMock.on(UpdateCommand).resolves({ Attributes: item });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(DeleteCommand).resolves({});
    ddbMock.on(TransactWriteCommand).resolves({});
  });

  describe.each([
    ['createItem', { name: '米', unit: '袋' }, 201],
    ['getItems', undefined, 200],
    ['getItem', undefined, 200],
    ['updateItem', { currentStock: 7 }, 200],
    ['addStock', { quantity: 1 }, 200],
    ['consumeStock', { quantity: 1 }, 200],
    ['getConsumptionHistory', undefined, 200],
    ['getEstimatedDepletionDate', undefined, 200],
  ])('%s', (name, body, successStatus) => {
    it(`家族関係があれば${successStatus}で、所有者のデータだけを対象にする`, async () => {
      setFamilyRelation(true);

      const result = await handler[name](buildEvent({ userId: ACTOR, query: { userId: OWNER }, body }));

      expect(result.statusCode).toBe(successStatus);
      expect(ddbMock.commandCalls(GetCommand, { TableName: FAMILIES_TABLE })[0].args[0].input.Key)
        .toEqual({ userId: ACTOR, familyUserId: OWNER });
      const userIds = accessedUserIds();
      expect(userIds.length).toBeGreaterThan(0);
      expect(new Set(userIds)).toEqual(new Set([OWNER]));
    });

    it('家族関係が無ければ403で、在庫・履歴を読み書きしない', async () => {
      setFamilyRelation(false);

      const result = await handler[name](buildEvent({ userId: ACTOR, query: { userId: OWNER }, body }));

      expect(result.statusCode).toBe(403);
      expect(accessedUserIds()).toEqual([]);
    });

    it('test-userは他人を指定できず403で、DynamoDBを呼ばない', async () => {
      setFamilyRelation(true);

      const result = await handler[name](buildEvent({ userId: TEST_USER, query: { userId: OWNER }, body }));

      expect(result.statusCode).toBe(403);
      expect(ddbMock.calls()).toHaveLength(0);
    });
  });

  it('createItem: 履歴に所有者と操作者を分けて残す (issue #720)', async () => {
    setFamilyRelation(true);
    const result = await handler.createItem(
      buildEvent({ userId: ACTOR, query: { userId: OWNER }, body: { name: '米', unit: '袋' } }));
    expect(JSON.parse(result.body).userId).toBe(OWNER);
    const puts = ddbMock.commandCalls(PutCommand).map((c) => c.args[0].input.Item);
    expect(puts[1]).toMatchObject({ userId: OWNER, actorUserId: ACTOR, type: 'creation' });
  });

  it('deleteItem: 家族関係があっても、所有者以外は403で削除しない (issue #720)', async () => {
    setFamilyRelation(true);
    const result = await handler.deleteItem(buildEvent({ userId: ACTOR, query: { userId: OWNER } }));
    expect(result.statusCode).toBe(403);
    expect(JSON.parse(result.body).message).toBe('Only the owner can delete this item');
    expect(ddbMock.commandCalls(DeleteCommand)).toHaveLength(0);
  });
});
