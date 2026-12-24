import { describe, it, expect } from 'vitest';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getEstimatedDepletionDate } from './handler';
import { ddbMock, setupHandlerTest, buildEvent, HISTORY_TABLE, TEST_USER } from './test-helpers';

const mockItem = (item) => ddbMock.on(GetCommand).resolves({
  Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 10, ...item },
});

const mockHistory = (items) => ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({ Items: items });

// 固定日時（2023-01-01T12:00:00Z）ちょうどの購入。経過日数0から予測が始まる
const PURCHASE = { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z', userId: TEST_USER };

const estimate = async (query) => {
  const result = await getEstimatedDepletionDate(buildEvent({ query }));
  return { statusCode: result.statusCode, body: JSON.parse(result.body) };
};

describe('getEstimatedDepletionDate', () => {
  setupHandlerTest();

  it('should estimate depletion date using averageConsumptionRate', async () => {
    mockItem({ averageConsumptionRate: 2.0 }); // 1日2個消費
    mockHistory([PURCHASE]);

    const { statusCode, body } = await estimate();

    expect(statusCode).toBe(200);
    expect(body.estimatedDepletionDate).toBe('2023-01-06T12:00:00.000Z');
    expect(body.dailyConsumption).toBe(2);
    expect(body.currentStock).toBe(10);
    expect(ddbMock.commandCalls(GetCommand)[0].args[0].input.Key.userId).toBe(TEST_USER);
  });

  it('should estimate depletion date and predictedStock based on reference date when date parameter is provided', async () => {
    mockItem({ averageConsumptionRate: 2.0 });
    mockHistory([PURCHASE]);

    const { statusCode, body } = await estimate({ date: '2023-01-05T12:00:00Z' });

    expect(statusCode).toBe(200);
    // 基準日2023-01-05時点の予測在庫: 10 - (2 * 4日) = 2
    // 残り日数: 2 / 2 = 1日
    // 在庫切れ予定日: 2023-01-05 + 1日 = 2023-01-06
    expect(body.predictedStock).toBe(2);
    expect(body.estimatedDepletionDate).toBe('2023-01-06T12:00:00.000Z');
    expect(body.dailyConsumption).toBe(2);
    expect(body.currentStock).toBe(10);
    expect(body.stockPercentage).toBe(10); // 2/20 = 10%
    expect(body.lastPurchaseQuantity).toBe(20);
  });

  it('should use current date when invalid date parameter is provided', async () => {
    mockItem({ averageConsumptionRate: 2.0 });
    mockHistory([PURCHASE]);

    const { statusCode, body } = await estimate({ date: 'invalid-date' });

    expect(statusCode).toBe(200);
    // 基準日が現在日付（2023-01-01T12:00:00Z） + 10/2 = 5日 = 2023-01-06T12:00:00Z
    expect(body.estimatedDepletionDate).toBe('2023-01-06T12:00:00.000Z');
    expect(body.dailyConsumption).toBe(2);
    expect(body.currentStock).toBe(10);
  });

  it('dailyConsumptionは小数第2位までに丸めた数値で返す（issue #732）', async () => {
    mockItem({ averageConsumptionRate: 14 / 15 }); // 0.9333...
    mockHistory([PURCHASE]);

    const { statusCode, body } = await estimate();

    expect(statusCode).toBe(200);
    expect(body.dailyConsumption).toBe(0.93);
  });

  it('should return 404 if item is not found', async () => {
    ddbMock.on(GetCommand).resolves({ Item: null });
    expect((await estimate()).statusCode).toBe(404);
  });

  it('should return 500 if dynamoDB fails', async () => {
    ddbMock.on(GetCommand).rejects(new Error('DynamoDB Error'));
    expect((await estimate()).statusCode).toBe(500);
  });

  describe('Stock Prediction Tests based on test-strategy-stock-prediction.md', () => {
    it('should return stock percentage based on last update when no purchase history exists', async () => {
      mockItem({ currentStock: 9, averageConsumptionRate: 1.0, updatedAt: '2023-01-02T12:00:00Z' });
      // 新しい順: 消費（1個）→ 在庫数の直接修正（10個）
      mockHistory([
        { type: 'consumption', quantity: 1, date: '2023-01-02T12:00:00Z', userId: TEST_USER },
        { type: 'update', quantity: 10, newStock: 10, date: '2023-01-01T12:00:00Z', userId: TEST_USER },
      ]);

      const { statusCode, body } = await estimate();

      expect(statusCode).toBe(200);
      // 購入履歴が無いため、直接修正時の10個を基準にする。9 / 10 = 90%
      expect(body.stockPercentage).toBe(90);
    });

    it.each([
      ['simple consumption case', { currentStock: 10, averageConsumptionRate: 1.0 }, '2023-01-11T12:00:00.000Z'],
      ['low stock case', { currentStock: 3, averageConsumptionRate: 1.0 }, '2023-01-04T12:00:00.000Z'],
      ['mid-term replenishment', { currentStock: 15, averageConsumptionRate: 1.0 }, '2023-01-16T12:00:00.000Z'],
      // 入力停止で消費率が低くなった場合。10 / 0.1 = 100日後
      ['long-term input stop case', { currentStock: 10, averageConsumptionRate: 0.1 }, '2023-04-11T12:00:00.000Z'],
    ])('should predict depletion date for %s', async (_label, item, expectedDate) => {
      mockItem(item);
      mockHistory([PURCHASE]);

      const { statusCode, body } = await estimate();

      expect(statusCode).toBe(200);
      expect(body.estimatedDepletionDate).toBe(expectedDate);
      expect(body.dailyConsumption).toBe(item.averageConsumptionRate);
      expect(body.currentStock).toBe(item.currentStock);
    });

    it.each([
      ['averageConsumptionRate is 0', { averageConsumptionRate: 0 }],
      ['averageConsumptionRate is not set (provisional)', {}],
    ])('should return null estimate when %s', async (_label, item) => {
      mockItem(item);

      const { statusCode, body } = await estimate();

      expect(statusCode).toBe(200);
      expect(body.estimatedDepletionDate).toBeNull();
      expect(body.dailyConsumption).toBe(0);
      expect(body.message).toContain('No consumption data available');
    });
  });
});
