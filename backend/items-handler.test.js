import { describe, it, expect, vi } from 'vitest';
import { PutCommand, UpdateCommand, GetCommand, QueryCommand, DeleteCommand, BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createItem, getItems, getItem, updateItem, deleteItem } from './handler';
import { ddbMock, setupHandlerTest, buildEvent, ITEMS_TABLE, HISTORY_TABLE, TEST_USER } from './test-helpers';

const conditionalCheckFailed = () => {
  const error = new Error('conditional');
  error.name = 'ConditionalCheckFailedException';
  return error;
};

describe('items-handler', () => {
  setupHandlerTest();

  describe('createItem', () => {
    const body = { name: 'Test Item', unit: 'pcs' };

    it('should create an item successfully with user-id', async () => {
      ddbMock.on(PutCommand).resolves({});

      const result = await createItem(buildEvent({ body }));

      expect(result.statusCode).toBe(201);
      expect(JSON.parse(result.body)).toEqual({
        userId: TEST_USER,
        itemId: 'mock-id',
        name: 'Test Item',
        unit: 'pcs',
        currentStock: 0,
        createdAt: '2023-01-01T12:00:00.000Z',
        updatedAt: '2023-01-01T12:00:00.000Z'
      });
    });

    it('should use default-user if x-user-id header is missing', async () => {
      ddbMock.on(PutCommand).resolves({});
      const result = await createItem({ headers: {}, body: JSON.stringify(body) });
      expect(JSON.parse(result.body).userId).toBe('default-user');
    });

    it('should return 400 if name or unit is missing', async () => {
      const result = await createItem(buildEvent({ body: { name: 'Test Item' } })); // unit missing
      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body).message).toBe('unit must be a string of 1 to 20 characters');
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(PutCommand).rejects(new Error('DynamoDB Error'));
      const result = await createItem(buildEvent({ body }));
      expect(result.statusCode).toBe(500);
      expect(JSON.parse(result.body).message).toBe('Internal Server Error');
    });

    it('should return 400 if body is missing', async () => {
      const result = await createItem({ ...buildEvent(), body: null });
      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body).message).toBe('Request body is missing');
    });
  });

  describe('getItems', () => {
    const mockItems = [{ itemId: '1', name: 'Item 1', userId: TEST_USER, createdAt: '2023-01-01T00:00:00Z' }];

    it('should return items successfully for specific user with updatedAt from history', async () => {
      ddbMock.on(QueryCommand, { TableName: ITEMS_TABLE }).resolves({ Items: mockItems });
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE })
        .resolves({ Items: [{ date: '2023-01-01T12:00:00Z', itemId: '1' }] });

      const result = await getItems(buildEvent());
      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body)[0].updatedAt).toBe('2023-01-01T12:00:00Z');
    });

    it('should fallback to createdAt if no history found', async () => {
      ddbMock.on(QueryCommand, { TableName: ITEMS_TABLE }).resolves({ Items: mockItems });
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({ Items: [] });

      const result = await getItems(buildEvent());
      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body)[0].updatedAt).toBe('2023-01-01T00:00:00Z');
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(QueryCommand).rejects(new Error('DynamoDB Error'));
      const result = await getItems(buildEvent());
      expect(result.statusCode).toBe(500);
    });
  });

  describe('getItemsのestimate同梱とgetItem (issue #725)', () => {
    const itemWithRate = {
      itemId: '1', name: 'Item 1', userId: TEST_USER, currentStock: 10,
      averageConsumptionRate: 1, createdAt: '2022-12-20T12:00:00Z',
    };
    const history = [
      { itemId: '1', userId: TEST_USER, type: 'purchase', quantity: 20, date: '2022-12-20T12:00:00Z' },
      { itemId: '1', userId: TEST_USER, type: 'consumption', quantity: 1, date: '2023-01-01T12:00:00Z' },
    ];

    it('getItemsの応答にestimateが含まれ、date指定が予測へ反映される', async () => {
      ddbMock.on(QueryCommand, { TableName: ITEMS_TABLE }).resolves({ Items: [itemWithRate] });
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({ Items: history });

      const result = await getItems(buildEvent({ query: { date: '2023-01-06T12:00:00Z' } }));
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      // 基準日2023-01-06時点で予測在庫5、1日1個消費で5日後に在庫切れ
      expect(body[0].estimate.predictedStock).toBe(5);
      expect(body[0].estimate.estimatedDepletionDate).toBe('2023-01-11T12:00:00.000Z');
      expect(body[0].updatedAt).toBe('2023-01-01T12:00:00Z');
    });

    it('履歴Queryは品目あたり1回で、複数ページを結合する', async () => {
      const second = { ...itemWithRate, itemId: '2', name: 'Item 2' };
      ddbMock.on(QueryCommand, { TableName: ITEMS_TABLE })
        .resolves({ Items: [itemWithRate, second] });
      // 1品目目は2ページ、2品目目は1ページで返る
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE })
        .resolvesOnce({ Items: [history[0]], LastEvaluatedKey: { itemId: '1', date: history[0].date } })
        .resolvesOnce({ Items: [history[1]] })
        .resolves({ Items: history });

      const result = await getItems(buildEvent());
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      // 2ページ目の履歴まで結合できているためupdatedAtが新しい方になる
      expect(body[0].updatedAt).toBe('2023-01-01T12:00:00Z');
      const historyCalls = ddbMock.commandCalls(QueryCommand)
        .filter((c) => c.args[0].input.TableName === HISTORY_TABLE);
      // 品目2件で履歴Queryは3回（1品目目のページング1回分を含む）。
      // estimate用の追加Queryは発生しない
      expect(historyCalls).toHaveLength(3);
      // 品目は並列に取得するため、2ページ目の呼び出しは最後になる
      expect(historyCalls[2].args[0].input.ExclusiveStartKey)
        .toEqual({ itemId: '1', date: history[0].date });
    });

    it('getItemはestimate付きで1品目を返す', async () => {
      ddbMock.on(GetCommand, { TableName: ITEMS_TABLE }).resolves({ Item: itemWithRate });
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({ Items: history });

      const result = await getItem(buildEvent({ itemId: '1' }));
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.itemId).toBe('1');
      expect(body.estimate.estimatedDepletionDate).toBeDefined();
    });

    it('getItemは品目が無ければ404を返す', async () => {
      ddbMock.on(GetCommand, { TableName: ITEMS_TABLE }).resolves({});
      const result = await getItem(buildEvent({ itemId: 'missing' }));
      expect(result.statusCode).toBe(404);
    });
  });

  describe('updateItem', () => {
    it('should update an item successfully and return updatedAt', async () => {
      // ALL_OLD（変更前）を返す
      ddbMock.on(UpdateCommand).resolves({ Attributes: { name: 'Old Name', currentStock: 4 } });
      ddbMock.on(PutCommand).resolves({});

      const result = await updateItem(buildEvent({ body: { name: 'Updated Name', currentStock: 10 } }));
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.name).toBe('Updated Name');
      expect(body.currentStock).toBe(10);
      const history = ddbMock.commandCalls(PutCommand).map((c) => c.args[0].input.Item)
        .find((item) => item.type === 'update');
      expect(history).toMatchObject({ quantity: 6, newStock: 10 });
      expect(body.updatedAt).toBe('2023-01-01T12:00:00.000Z');
    });

    it('should return 400 if no update parameters provided', async () => {
      const result = await updateItem(buildEvent({ body: {} }));
      expect(result.statusCode).toBe(400);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(UpdateCommand).rejects(new Error('DynamoDB Error'));
      const result = await updateItem(buildEvent({ body: { name: 'New' } }));
      expect(result.statusCode).toBe(500);
    });

    it('存在しない品目のupdateItemは404 (issue #721)', async () => {
      ddbMock.on(UpdateCommand).rejects(conditionalCheckFailed());
      const result = await updateItem(buildEvent({ itemId: 'missing', body: { name: '新しい名前' } }));
      expect(result.statusCode).toBe(404);
      expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
    });
  });

  describe('deleteItem', () => {
    it('should delete an item successfully', async () => {
      ddbMock.on(DeleteCommand).resolves({});
      ddbMock.on(QueryCommand).resolves({ Items: [] });
      const result = await deleteItem(buildEvent());
      expect(result.statusCode).toBe(204);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(DeleteCommand).rejects(new Error('DynamoDB Error'));
      const result = await deleteItem(buildEvent());
      expect(result.statusCode).toBe(500);
    });

    it('存在しない品目のDELETEは404', async () => {
      ddbMock.on(DeleteCommand).rejects(conditionalCheckFailed());
      const result = await deleteItem(buildEvent({ itemId: 'missing' }));
      expect(result.statusCode).toBe(404);
    });

    it('削除時に履歴も25件ずつバッチ削除される', async () => {
      ddbMock.on(DeleteCommand).resolves({});
      const history = Array.from({ length: 26 }, (_, i) => ({
        itemId: 'item-1', date: `2023-01-01T00:00:${String(i).padStart(2, '0')}.000Z`,
      }));
      ddbMock.on(QueryCommand).resolves({ Items: history });
      ddbMock.on(BatchWriteCommand).resolves({});
      const result = await deleteItem(buildEvent());
      expect(result.statusCode).toBe(204);
      const batches = ddbMock.commandCalls(BatchWriteCommand);
      expect(batches).toHaveLength(2);
      const sizes = batches.map((c) => Object.values(c.args[0].input.RequestItems)[0].length);
      expect(sizes).toEqual([25, 1]);
    });

    const historyEntry = (i) => ({ itemId: 'item-1', date: `2023-01-01T00:00:0${i}.000Z` });
    const deletedKeys = () => ddbMock.commandCalls(BatchWriteCommand)
      .map((c) => c.args[0].input.RequestItems[HISTORY_TABLE].map((r) => r.DeleteRequest.Key));
    // 再試行の待ち時間は偽タイマーで進める
    const deleteItemWithTimers = async () => {
      const pending = deleteItem(buildEvent());
      await vi.runAllTimersAsync();
      return pending;
    };

    it('履歴のQueryが複数ページでも全件削除する', async () => {
      ddbMock.on(DeleteCommand).resolves({});
      ddbMock.on(QueryCommand)
        .resolvesOnce({ Items: [historyEntry(1)], LastEvaluatedKey: historyEntry(1) })
        .resolves({ Items: [historyEntry(2)] });
      ddbMock.on(BatchWriteCommand).resolves({});

      const result = await deleteItem(buildEvent());

      expect(result.statusCode).toBe(204);
      expect(ddbMock.commandCalls(QueryCommand)[1].args[0].input.ExclusiveStartKey)
        .toEqual(historyEntry(1));
      expect(deletedKeys()).toEqual([[historyEntry(1)], [historyEntry(2)]]);
    });

    it('未処理(UnprocessedItems)の履歴は再試行して削除する', async () => {
      ddbMock.on(DeleteCommand).resolves({});
      ddbMock.on(QueryCommand).resolves({ Items: [historyEntry(1), historyEntry(2)] });
      ddbMock.on(BatchWriteCommand)
        .resolvesOnce({
          UnprocessedItems: { [HISTORY_TABLE]: [{ DeleteRequest: { Key: historyEntry(2) } }] },
        })
        .resolves({});

      const result = await deleteItemWithTimers();

      expect(result.statusCode).toBe(204);
      expect(deletedKeys()).toEqual([[historyEntry(1), historyEntry(2)], [historyEntry(2)]]);
    });

    it('再試行しても履歴が残る場合は、成功(204)を返さない', async () => {
      ddbMock.on(DeleteCommand).resolves({});
      ddbMock.on(QueryCommand).resolves({ Items: [historyEntry(1)] });
      ddbMock.on(BatchWriteCommand).resolves({
        UnprocessedItems: { [HISTORY_TABLE]: [{ DeleteRequest: { Key: historyEntry(1) } }] },
      });

      const result = await deleteItemWithTimers();

      expect(result.statusCode).toBe(500);
    });
  });
});
