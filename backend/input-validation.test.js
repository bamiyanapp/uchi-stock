import { describe, it, expect } from 'vitest';
import { PutCommand, UpdateCommand, GetCommand, DeleteCommand, BatchWriteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createItem, updateItem, addStock, consumeStock } from './handler';
import { ddbMock, setupHandlerTest, buildEvent } from './test-helpers';

const WRITE_COMMANDS = [PutCommand, UpdateCommand, DeleteCommand, BatchWriteCommand, TransactWriteCommand];

const expectRejectedWithoutWrite = (result) => {
  expect(result.statusCode).toBe(400);
  for (const command of WRITE_COMMANDS) {
    expect(ddbMock.commandCalls(command)).toHaveLength(0);
  }
};

describe('入力検証 (issue #718)', () => {
  setupHandlerTest();

  // 時刻は2023-01-01T12:00:00Zに固定している
  const invalidStockChanges = [
    ['quantityが文字列', { quantity: '5' }],
    ['quantityが0', { quantity: 0 }],
    ['quantityが負数', { quantity: -1 }],
    ['quantityが上限超過', { quantity: 100001 }],
    ['dateが日付として解釈できない', { quantity: 1, date: 'not-a-date' }],
    ['dateが文字列以外', { quantity: 1, date: 20230101 }],
    ['dateが1日以上未来', { quantity: 1, date: '2023-01-02T12:00:00Z' }],
    ['memoが文字列以外', { quantity: 1, memo: { text: 'a' } }],
    ['memoが201文字', { quantity: 1, memo: 'あ'.repeat(201) }],
  ];

  it.each(invalidStockChanges)('addStock: %sの場合は400で書き込まない', async (_label, body) => {
    expectRejectedWithoutWrite(await addStock(buildEvent({ body })));
  });

  it.each(invalidStockChanges)('consumeStock: %sの場合は400で書き込まない', async (_label, body) => {
    expectRejectedWithoutWrite(await consumeStock(buildEvent({ body })));
  });

  it.each([
    ['nameが空白のみ', { name: '   ', unit: '個' }],
    ['nameが101文字', { name: 'あ'.repeat(101), unit: '個' }],
    ['nameが文字列以外', { name: 123, unit: '個' }],
    ['unitが空白のみ', { name: '米', unit: '   ' }],
    ['unitが21文字', { name: '米', unit: 'あ'.repeat(21) }],
    ['unitが文字列以外', { name: '米', unit: true }],
  ])('createItem: %sの場合は400で書き込まない', async (_label, body) => {
    expectRejectedWithoutWrite(await createItem(buildEvent({ body })));
  });

  it.each([
    ['nameが空文字', { name: '' }],
    ['nameが文字列以外', { name: 123 }],
    ['unitが21文字', { unit: 'あ'.repeat(21) }],
    ['currentStockが負数', { currentStock: -1 }],
    ['currentStockが文字列', { currentStock: '5' }],
    ['currentStockが上限超過', { currentStock: 100001 }],
    ['memoが201文字', { currentStock: 1, memo: 'あ'.repeat(201) }],
    ['正しいnameと不正なcurrentStock', { name: '米', currentStock: -1 }],
  ])('updateItem: %sの場合は400で書き込まない', async (_label, body) => {
    expectRejectedWithoutWrite(await updateItem(buildEvent({ body })));
  });

  it('addStock: dateはISO形式へ正規化して保存する', async () => {
    ddbMock.on(TransactWriteCommand).resolves({});
    ddbMock.on(GetCommand).resolves({ Item: { itemId: 'item-1', currentStock: 1 } });
    const result = await addStock(buildEvent({ body: { quantity: 1, date: '2022-12-31' } }));
    expect(result.statusCode).toBe(200);
    const [{ Put }] = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
    expect(Put.Item.date).toBe('2022-12-31T00:00:00.000Z');
  });
});
