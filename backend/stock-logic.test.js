import { describe, it, expect } from 'vitest';
const { calculateAverageConsumptionRate, calculateEstimatedDepletion } = require('./stock-logic');

describe('stock-logic', () => {
  const referenceDate = new Date('2026-01-24T00:00:00Z');

  describe('calculateAverageConsumptionRate', () => {
    it('単純消費ケース：10日間で10個消費', () => {
      const history = [
        { type: 'consumption', quantity: 1, date: new Date('2026-01-14T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-15T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-16T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-17T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-18T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-19T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-20T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-21T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-22T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 1, date: new Date('2026-01-23T00:00:00Z').toISOString() },
      ];
      // 14日から24日までは10日間。合計10個消費なので、1.0個/日
      const rate = calculateAverageConsumptionRate(history, referenceDate);
      expect(rate).toBeCloseTo(1.0);
    });

    it('履歴が空の場合は0を返す', () => {
      expect(calculateAverageConsumptionRate([], referenceDate)).toBe(0);
    });

    it('消費以外の履歴は数量に含めないが、観測開始には含める', () => {
      const history = [
        { type: 'purchase', quantity: 10, date: new Date('2026-01-14T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 5, date: new Date('2026-01-14T00:00:00Z').toISOString() },
        { type: 'consumption', quantity: 5, date: new Date('2026-01-19T00:00:00Z').toISOString() },
      ];
      // 14日から24日まで10日間。消費合計10個。
      const rate = calculateAverageConsumptionRate(history, referenceDate);
      expect(rate).toBeCloseTo(1.0);
    });

    // issue #726 の期待値表（dNは基準時刻からN日後）
    describe('観測開始を最も古い履歴とする（issue #726）', () => {
      const d = (days) => new Date(referenceDate.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
      const at = (days) => new Date(referenceDate.getTime() + days * 24 * 60 * 60 * 1000);

      it.each([
        ['登録・購入から20日で消費合計10', [
          { type: 'creation', quantity: 0, date: d(0) },
          { type: 'purchase', quantity: 12, date: d(0) },
          { type: 'consumption', quantity: 5, date: d(10) },
          { type: 'consumption', quantity: 5, date: d(20) },
        ], 20, 0.5],
        ['消費記録が1件でも算出できる', [
          { type: 'creation', quantity: 0, date: d(0) },
          { type: 'consumption', quantity: 5, date: d(10) },
        ], 10, 0.5],
        ['経過が1日未満なら0', [
          { type: 'creation', quantity: 0, date: d(0) },
          { type: 'consumption', quantity: 3, date: d(0.5) },
        ], 0.5, 0],
        ['消費記録が無ければ0', [
          { type: 'creation', quantity: 0, date: d(0) },
          { type: 'purchase', quantity: 12, date: d(0) },
        ], 20, 0],
        ['creationの無い旧データは最も古い消費記録から数える', [
          { type: 'consumption', quantity: 5, date: d(10) },
          { type: 'consumption', quantity: 5, date: d(20) },
        ], 20, 1.0],
        ['空配列は0', [], 0, 0],
      ])('%s', (_name, history, referenceDays, expected) => {
        expect(calculateAverageConsumptionRate(history, at(referenceDays))).toBeCloseTo(expected);
      });
    });
  });

  describe('calculateEstimatedDepletion', () => {
    it('単純消費ケース：在庫10、消費1/日', () => {
      const item = {
        currentStock: 10,
        averageConsumptionRate: 1.0,
        createdAt: new Date('2026-01-14T00:00:00Z').toISOString()
      };
      const history = [
        { type: 'purchase', quantity: 10, date: new Date('2026-01-24T00:00:00Z').toISOString() }
      ];
      const result = calculateEstimatedDepletion(item, history, referenceDate);
      
      // 基準日が24日で、在庫10、消費1なので、10日後の2月3日が在庫切れ
      expect(result.dailyConsumption).toBe(1.0);
      expect(result.predictedStock).toBe(10);
      expect(new Date(result.estimatedDepletionDate).getTime()).toBe(new Date('2026-02-03T00:00:00Z').getTime());
      expect(result.stockPercentage).toBe(100);
    });

    it('予測在庫の計算：最後の更新から3日経過', () => {
      const item = {
        currentStock: 7, // 21日時点
        averageConsumptionRate: 1.0,
        createdAt: new Date('2026-01-14T00:00:00Z').toISOString()
      };
      const history = [
        { type: 'consumption', quantity: 1, date: new Date('2026-01-21T00:00:00Z').toISOString() }
      ];
      // 基準日24日は21日から3日後。予測在庫は 7 - (1 * 3) = 4
      const result = calculateEstimatedDepletion(item, history, referenceDate);
      expect(result.predictedStock).toBe(4);
      expect(new Date(result.estimatedDepletionDate).getTime()).toBe(new Date('2026-01-28T00:00:00Z').getTime());
    });

    it('在庫切れの場合：予測在庫は0', () => {
      const item = {
        currentStock: 1,
        averageConsumptionRate: 1.0,
        createdAt: new Date('2026-01-14T00:00:00Z').toISOString()
      };
      const history = [
        { type: 'consumption', quantity: 1, date: new Date('2026-01-20T00:00:00Z').toISOString() }
      ];
      // 20日から24日までは4日経過。在庫1なので既に切れているはず。
      const result = calculateEstimatedDepletion(item, history, referenceDate);
      expect(result.predictedStock).toBe(0);
      expect(new Date(result.estimatedDepletionDate).getTime()).toBe(referenceDate.getTime());
    });

    it('消費ペースが0の場合', () => {
      const item = { currentStock: 10, averageConsumptionRate: 0 };
      const result = calculateEstimatedDepletion(item, [], referenceDate);
      expect(result.estimatedDepletionDate).toBeNull();
      expect(result.dailyConsumption).toBe(0);
    });
  });

  describe('複雑なシナリオ (seed-test-stock-prediction より)', () => {
    it('平均消費ケース（変動）：平均1/日', () => {
      const now = referenceDate;
      const history = [
        { daysAgo: 15, type: "purchase", quantity: 15, memo: "初期購入" },
        { daysAgo: 14, type: "consumption", quantity: 0.5 },
        { daysAgo: 13, type: "consumption", quantity: 1.5 },
        { daysAgo: 12, type: "consumption", quantity: 1 },
        { daysAgo: 11, type: "consumption", quantity: 0.5 },
        { daysAgo: 10, type: "consumption", quantity: 1.5 },
        { daysAgo: 9, type: "consumption", quantity: 1 },
        { daysAgo: 8, type: "consumption", quantity: 0.5 },
        { daysAgo: 7, type: "consumption", quantity: 1.5 },
        { daysAgo: 6, type: "consumption", quantity: 1 },
        { daysAgo: 5, type: "consumption", quantity: 0.5 },
        { daysAgo: 4, type: "consumption", quantity: 1.5 },
        { daysAgo: 3, type: "consumption", quantity: 1 },
        { daysAgo: 2, type: "consumption", quantity: 0.5 },
        { daysAgo: 1, type: "consumption", quantity: 1.5 }
      ].map(h => ({
        ...h,
        date: new Date(now.getTime() - h.daysAgo * 24 * 60 * 60 * 1000).toISOString()
      }));

      const rate = calculateAverageConsumptionRate(history, referenceDate);
      // 観測開始は15日前の購入。消費合計14を15日で割る（issue #726）。
      expect(rate).toBeCloseTo(14 / 15);

      const item = {
        currentStock: 1, // 最後の履歴(1日前)時点での在庫
        averageConsumptionRate: rate,
        createdAt: history[0].date
      };
      const result = calculateEstimatedDepletion(item, history, referenceDate);
      // 1日前から基準日までで14/15個消費される予測なので、予測在庫は1/15個。
      expect(result.predictedStock).toBe(0.07);
      expect(new Date(result.estimatedDepletionDate).getTime()).toBeCloseTo(
        referenceDate.getTime() + (1 / 14) * 24 * 60 * 60 * 1000,
        -3
      );
    });
  });

  describe('在庫数直接修正と予測 (issue #729)', () => {
    const item = { currentStock: 6, averageConsumptionRate: 1, createdAt: '2026-01-01T00:00:00Z' };

    it('newStockありのupdateが在庫割合の基準になる', () => {
      const history = [
        { type: 'purchase', quantity: 12, date: '2026-01-10T00:00:00Z' },
        { type: 'update', quantity: -6, newStock: 6, date: '2026-01-20T00:00:00Z' },
        { type: 'consumption', quantity: 0, date: '2026-01-24T00:00:00Z' },
      ];
      const result = calculateEstimatedDepletion(item, history, referenceDate);
      expect(result.lastPurchaseQuantity).toBe(6);
    });

    it('newStockなしの旧updateは基準・確定時点のどちらにも使われない', () => {
      const history = [
        { type: 'purchase', quantity: 12, date: '2026-01-14T00:00:00Z' },
        { type: 'update', quantity: 0, date: '2026-01-23T00:00:00Z' },
      ];
      const result = calculateEstimatedDepletion(
        { ...item, currentStock: 12 }, history, referenceDate);
      // 基準は購入12のまま。確定時点は購入日（10日前）として予測が進む
      expect(result.lastPurchaseQuantity).toBe(12);
      expect(result.predictedStock).toBe(2);
    });
  });
});
