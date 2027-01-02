import { describe, it, expect } from 'vitest';
import { PutCommand, QueryCommand, DeleteCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { seed } from './seed-stock';
import { ddbMock, setupHandlerTest } from './test-helpers';

setupHandlerTest();

const ITEMS = 'uchi-stock-app-items-v2';
const HISTORY = 'uchi-stock-app-stock-history-v4';

const inputs = (command) => ddbMock.commandCalls(command).map((call) => call.args[0].input);
const putItems = (table) => inputs(PutCommand).filter((i) => i.TableName === table).map((i) => i.Item);

describe('seed-stock（デモ画面のサンプルデータ投入。issue #730）', () => {
  it('test-userの品目と履歴だけを、現行のテーブルへ書き込む', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    await seed();

    expect(inputs(PutCommand).every((i) => [ITEMS, HISTORY].includes(i.TableName))).toBe(true);
    expect(inputs(PutCommand).every((i) => i.Item.userId === 'test-user')).toBe(true);
    expect(putItems(ITEMS).length).toBeGreaterThan(0);
    // 予測がデモ画面に表示されるよう、消費ペースを持たせる
    expect(putItems(ITEMS).every((item) => item.averageConsumptionRate > 0)).toBe(true);
    expect(putItems(ITEMS).every((item) => item.currentStock >= 0)).toBe(true);
  });

  it('全件走査をせず、サンプル品目の古い履歴だけを消す（再実行しても増えない）', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(QueryCommand, { ExpressionAttributeValues: { ':itemId': 'demo-rice', ':userId': 'test-user' } })
      .resolves({ Items: [{ itemId: 'demo-rice', date: '2022-01-01T00:00:00.000Z' }] });

    await seed();

    expect(ddbMock.commandCalls(ScanCommand)).toHaveLength(0);
    expect(inputs(QueryCommand).every((i) => i.ExpressionAttributeValues[':userId'] === 'test-user')).toBe(true);
    expect(inputs(DeleteCommand)).toEqual([
      { TableName: HISTORY, Key: { itemId: 'demo-rice', date: '2022-01-01T00:00:00.000Z' } },
    ]);
    // 品目IDは固定。再実行は同じ品目の上書きになる
    const first = putItems(ITEMS).map((item) => item.itemId);
    ddbMock.resetHistory();
    await seed();
    expect(putItems(ITEMS).map((item) => item.itemId)).toEqual(first);
  });

  it('dryRunではDynamoDBを呼ばない', async () => {
    await seed({ dryRun: true });

    expect(ddbMock.calls()).toHaveLength(0);
  });
});
