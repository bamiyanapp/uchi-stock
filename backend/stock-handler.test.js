import { describe, it, expect } from 'vitest';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { addStock, consumeStock, getConsumptionHistory } from './handler';
import { ddbMock, setupHandlerTest, buildEvent, TEST_USER } from './test-helpers';

const transactItemsOf = (call) => call.args[0].input.TransactItems;

describe('stock-handler', () => {
  setupHandlerTest();

  describe('addStock', () => {
    it('should add stock successfully for user and return updatedAt', async () => {
      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({ Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 5 } });

      const result = await addStock(buildEvent({ body: { quantity: 5, memo: 'Buy' } }));

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body).updatedAt).toBe('2023-01-01T12:00:00.000Z');

      // 履歴追加と在庫更新は1トランザクション（issue #721）
      expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
      const transactItems = transactItemsOf(ddbMock.commandCalls(TransactWriteCommand)[0]);
      expect(transactItems).toHaveLength(2);
      expect(transactItems[0].Put.Item.userId).toBe(TEST_USER);
      expect(transactItems[0].Put.ConditionExpression).toBe('attribute_not_exists(itemId)');
      expect(transactItems[1].Update.Key.userId).toBe(TEST_USER);
      expect(transactItems[1].Update.ConditionExpression).toBe('attribute_exists(itemId)');
    });

    it('should return 400 if quantity is missing or invalid', async () => {
      const result = await addStock(buildEvent({ body: { quantity: 0 } }));
      expect(result.statusCode).toBe(400);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(TransactWriteCommand).rejects(new Error('DynamoDB Error'));
      const result = await addStock(buildEvent({ body: { quantity: 5 } }));
      expect(result.statusCode).toBe(500);
    });
  });

  describe('consumeStock', () => {
    it('should consume stock successfully for user and update averageConsumptionRate', async () => {
      // 消費履歴のクエリをモック（平均消費ペース計算用）
      ddbMock.on(QueryCommand).resolves({
        Items: [
          { date: '2022-12-25T12:00:00Z', quantity: 1, type: 'consumption', userId: TEST_USER },
          { date: '2022-12-30T12:00:00Z', quantity: 1, type: 'consumption', userId: TEST_USER }
        ]
      });
      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({
        Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 3, averageConsumptionRate: 0.4 }
      });

      const result = await consumeStock(buildEvent({ body: { quantity: 2 } }));

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.averageConsumptionRate).toBeDefined();
      expect(body.updatedAt).toBe('2023-01-01T12:00:00.000Z');

      expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
      const transactItems = transactItemsOf(ddbMock.commandCalls(TransactWriteCommand)[0]);
      expect(transactItems).toHaveLength(2);
      expect(transactItems[0].Put.Item.userId).toBe(TEST_USER);
      expect(transactItems[0].Put.ConditionExpression).toBe('attribute_not_exists(itemId)');
      expect(transactItems[1].Update.ExpressionAttributeValues[':rate']).toBeDefined();
      expect(transactItems[1].Update.ConditionExpression)
        .toBe('attribute_exists(itemId) AND currentStock >= :q');
    });

    it('消費記録が今回の1件だけでも、登録日からの経過日数でペースを保存する（issue #726）', async () => {
      // 基準時刻（2023-01-01T12:00:00Z）の10日前に登録し、今回はじめて5個消費する
      ddbMock.on(QueryCommand).resolves({
        Items: [{ date: '2022-12-22T12:00:00Z', quantity: 0, type: 'creation', userId: TEST_USER }],
      });
      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({ Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 5 } });

      const result = await consumeStock(buildEvent({ body: { quantity: 5 } }));

      expect(result.statusCode).toBe(200);
      const transactItems = transactItemsOf(ddbMock.commandCalls(TransactWriteCommand)[0]);
      expect(transactItems[1].Update.ExpressionAttributeValues[':rate']).toBeCloseTo(0.5);
    });

    it('should set averageConsumptionRate to 0 when not enough history', async () => {
      // 消費履歴が少ない場合
      ddbMock.on(QueryCommand).resolves({ Items: [] });
      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({
        Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 3, averageConsumptionRate: 0 }
      });

      const result = await consumeStock(buildEvent({ body: { quantity: 2 } }));
      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body).averageConsumptionRate).toBe(0);
    });

    it('should return 400 if quantity is missing or invalid', async () => {
      const result = await consumeStock(buildEvent({ body: { quantity: -1 } }));
      expect(result.statusCode).toBe(400);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(QueryCommand).resolves({ Items: [] });
      ddbMock.on(TransactWriteCommand).rejects(new Error('DynamoDB Error'));
      const result = await consumeStock(buildEvent({ body: { quantity: 2 } }));
      expect(result.statusCode).toBe(500);
    });
  });

  describe('在庫更新の原子性 (issue #721)', () => {
    const canceled = (reasons) => {
      const error = new Error('canceled');
      error.name = 'TransactionCanceledException';
      error.CancellationReasons = reasons;
      return error;
    };

    it('存在しない品目への追加は404', async () => {
      ddbMock.on(TransactWriteCommand).rejects(canceled([
        { Code: 'None' }, { Code: 'ConditionalCheckFailed' },
      ]));
      const result = await addStock(buildEvent({ body: { quantity: 1 } }));
      expect(result.statusCode).toBe(404);
    });

    it('在庫不足の消費は409', async () => {
      ddbMock.on(QueryCommand).resolves({ Items: [] });
      ddbMock.on(TransactWriteCommand).rejects(canceled([
        { Code: 'None' },
        { Code: 'ConditionalCheckFailed', Item: { itemId: { S: 'item-1' } } },
      ]));
      const result = await consumeStock(buildEvent({ body: { quantity: 99 } }));
      expect(result.statusCode).toBe(409);
      expect(JSON.parse(result.body).message).toBe('Insufficient stock');
    });

    it('クライアント指定日時の履歴キー衝突は409', async () => {
      ddbMock.on(TransactWriteCommand).rejects(canceled([
        { Code: 'ConditionalCheckFailed' }, { Code: 'None' },
      ]));
      const result = await addStock(buildEvent({ body: { quantity: 1, date: '2023-01-01T00:00:00.000Z' } }));
      expect(result.statusCode).toBe(409);
      expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
    });

    it('サーバー生成日時の衝突は1ミリ秒進めて再試行する', async () => {
      ddbMock.on(TransactWriteCommand)
        .rejectsOnce(canceled([{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }]))
        .resolves({});
      ddbMock.on(GetCommand).resolves({ Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 1 } });
      const result = await addStock(buildEvent({ body: { quantity: 1 } }));
      expect(result.statusCode).toBe(200);
      const calls = ddbMock.commandCalls(TransactWriteCommand);
      expect(calls).toHaveLength(2);
      const dates = calls.map((c) => transactItemsOf(c)[0].Put.Item.date);
      expect(new Date(dates[1]) - new Date(dates[0])).toBe(1);
    });
  });

  describe('getConsumptionHistory', () => {
    it('should return history successfully', async () => {
      const mockHistory = [{ historyId: 'h1', itemId: 'item-1', type: 'consumption', date: '2023-01-01T12:00:00Z', userId: TEST_USER }];
      ddbMock.on(QueryCommand).resolves({ Items: mockHistory });

      const result = await getConsumptionHistory(buildEvent());

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body)).toEqual(mockHistory);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(QueryCommand).rejects(new Error('DynamoDB Error'));
      const result = await getConsumptionHistory(buildEvent());
      expect(result.statusCode).toBe(500);
    });
  });
});
