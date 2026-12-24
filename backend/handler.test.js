import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, GetCommand, QueryCommand, DeleteCommand, BatchWriteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createRequire } from 'node:module';
import {
  createItem,
  getItems,
  getItem,
  updateItem,
  deleteItem,
  addStock,
  consumeStock,
  getConsumptionHistory,
  getEstimatedDepletionDate,
  reportClientError
} from './handler';
import crypto from 'crypto';

// firebase-admin/app・firebase-admin/authはサブパスエクスポートのゲッター形式で
// 公開されており、vi.mock()ではhandler.js側のrequire()に反映されないため、
// 実モジュールのgetter自体をvi.spyOnで差し替える
const requireCjs = createRequire(import.meta.url);
const firebaseApp = requireCjs('firebase-admin/app');
const firebaseAuth = requireCjs('firebase-admin/auth');

const ddbMock = mockClient(DynamoDBDocumentClient);

// crypto.randomUUID をモック化
vi.spyOn(crypto, 'randomUUID').mockReturnValue('mock-id');
// console.error をモック化してテストログを汚さないようにする
vi.spyOn(console, 'error').mockImplementation(() => {});

describe('うちストック API', () => {
  const ITEMS_TABLE = 'uchi-stock-app-items';
  const HISTORY_TABLE = 'uchi-stock-app-stock-history';
  const USERS_TABLE = 'uchi-stock-app-users';
  const TEST_USER = 'test-user';

  beforeEach(() => {
    ddbMock.reset();
    process.env.TABLE_NAME = ITEMS_TABLE;
    process.env.STOCK_HISTORY_TABLE_NAME = HISTORY_TABLE;
    process.env.USERS_TABLE_NAME = USERS_TABLE;
    // 日時を固定
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2023-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('createItem', () => {
    it('should create an item successfully with user-id', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
      };

      ddbMock.on(PutCommand).resolves({});
      ddbMock.on(UpdateCommand).resolves({});

      const result = await createItem(event);

      expect(result.statusCode).toBe(201);
      const body = JSON.parse(result.body);
      expect(body).toEqual({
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
        const event = {
          headers: {},
          body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
        };
  
        ddbMock.on(PutCommand).resolves({});
  
      const result = await createItem(event);
      const body = JSON.parse(result.body);
      expect(body.userId).toBe('default-user');
    });

    it('should allow test-user even if NODE_ENV is not test', async () => {
      const originalEnv = process.env.NODE_ENV;
      const originalAllowInsecure = process.env.ALLOW_INSECURE_USER_ID;
      
      try {
        process.env.NODE_ENV = 'production';
        process.env.ALLOW_INSECURE_USER_ID = 'false';
        
        const event = {
          headers: { 'x-user-id': 'test-user' },
          body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
        };
        
        ddbMock.on(PutCommand).resolves({});
        
        const result = await createItem(event);
        expect(result.statusCode).toBe(201);
        const body = JSON.parse(result.body);
        expect(body.userId).toBe('test-user');
      } finally {
        process.env.NODE_ENV = originalEnv;
        process.env.ALLOW_INSECURE_USER_ID = originalAllowInsecure;
      }
    });

    it('should return 401 if unauthorized and not test-user in production', async () => {
      const originalEnv = process.env.NODE_ENV;
      const originalAllowInsecure = process.env.ALLOW_INSECURE_USER_ID;
      
      try {
        process.env.NODE_ENV = 'production';
        process.env.ALLOW_INSECURE_USER_ID = 'false';
        
        const event = {
          headers: { 'x-user-id': 'other-user' },
          body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
        };
        
        const result = await createItem(event);
        expect(result.statusCode).toBe(401);
        expect(JSON.parse(result.body).detail).toBe('Authorization header is missing');
      } finally {
        process.env.NODE_ENV = originalEnv;
        process.env.ALLOW_INSECURE_USER_ID = originalAllowInsecure;
      }
    });

    it('should return 400 if name or unit is missing', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        body: JSON.stringify({ name: 'Test Item' }), // unit missing
      };
      const result = await createItem(event);
      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body).message).toBe('unit must be a string of 1 to 20 characters');
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(PutCommand).rejects(new Error('DynamoDB Error'));
      const event = {
        headers: { 'x-user-id': TEST_USER },
        body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
      };
      const result = await createItem(event);
      expect(result.statusCode).toBe(500);
      expect(JSON.parse(result.body).message).toBe('Internal Server Error');
    });

    it('should return 401 if unauthorized in production', async () => {
      // 本番環境をシミュレート
      const oldAllowInsecure = process.env.ALLOW_INSECURE_USER_ID;
      const oldNodeEnv = process.env.NODE_ENV;
      process.env.ALLOW_INSECURE_USER_ID = 'false';
      process.env.NODE_ENV = 'production';

      try {
        const event = {
          headers: {}, // No x-user-id, no Authorization
          body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
        };
        const result = await createItem(event);
        expect(result.statusCode).toBe(401);
        expect(JSON.parse(result.body).detail).toBe('Authorization header is missing');
      } finally {
        process.env.ALLOW_INSECURE_USER_ID = oldAllowInsecure;
        process.env.NODE_ENV = oldNodeEnv;
      }
    });

    it('should return 400 if body is missing', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        body: null
      };
      const result = await createItem(event);
      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body).message).toBe('Request body is missing');
    });

    it('should sync user info when Authorization header is present', async () => {
      // firebase-admin（モジュラーAPI）のモックを設定
      vi.spyOn(firebaseApp, 'getApps', 'get').mockReturnValue(() => [{ name: 'mock-app' }]);
      const verifyIdTokenMock = vi.fn().mockResolvedValue({
        uid: 'uid123',
        email: 'test@example.com',
        name: 'Test User',
        picture: 'https://example.com/photo.jpg'
      });
      vi.spyOn(firebaseAuth, 'getAuth', 'get').mockReturnValue(() => ({
        verifyIdToken: verifyIdTokenMock
      }));

      const event = {
        headers: { 'Authorization': 'Bearer mock-token' },
        body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
      };

      ddbMock.on(PutCommand).resolves({});

      const result = await createItem(event);

      expect(result.statusCode).toBe(201);
      
      // users テーブルへの条件付きUpdateCommandが呼ばれたか確認（issue #740）
      const userSyncCall = ddbMock.calls().find(c =>
        c.args[0] instanceof UpdateCommand &&
        c.args[0].input.TableName === USERS_TABLE
      );
      expect(userSyncCall).toBeDefined();
      expect(userSyncCall.args[0].input.Key).toEqual({ userId: 'uid123' });
      expect(userSyncCall.args[0].input.ExpressionAttributeValues).toMatchObject({
        ':email': 'test@example.com',
        ':displayName': 'Test User',
        ':photoURL': 'https://example.com/photo.jpg'
      });
    });
  });

  describe('getItems', () => {
    it('should return items successfully for specific user with updatedAt from history', async () => {
      const mockItems = [{ itemId: '1', name: 'Item 1', userId: TEST_USER, createdAt: '2023-01-01T00:00:00Z' }];
      const mockHistory = [{ date: '2023-01-01T12:00:00Z', itemId: '1' }];
      
      // Items取得用のモック
      ddbMock.on(QueryCommand, {
        TableName: ITEMS_TABLE,
      }).resolves({ Items: mockItems });

      // History取得用のモック
      ddbMock.on(QueryCommand, {
        TableName: HISTORY_TABLE,
      }).resolves({ Items: mockHistory });

      const result = await getItems({ headers: { 'x-user-id': TEST_USER } });
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body[0].updatedAt).toBe('2023-01-01T12:00:00Z');
    });

    it('should fallback to createdAt if no history found', async () => {
      const mockItems = [{ itemId: '1', name: 'Item 1', userId: TEST_USER, createdAt: '2023-01-01T00:00:00Z' }];
      
      ddbMock.on(QueryCommand, {
        TableName: ITEMS_TABLE,
      }).resolves({ Items: mockItems });

      ddbMock.on(QueryCommand, {
        TableName: HISTORY_TABLE,
      }).resolves({ Items: [] });

      const result = await getItems({ headers: { 'x-user-id': TEST_USER } });
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body[0].updatedAt).toBe('2023-01-01T00:00:00Z');
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(QueryCommand).rejects(new Error('DynamoDB Error'));
      const result = await getItems({ headers: { 'x-user-id': TEST_USER } });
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

      const result = await getItems({
        headers: { 'x-user-id': TEST_USER },
        queryStringParameters: { date: '2023-01-06T12:00:00Z' },
      });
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

      const result = await getItems({ headers: { 'x-user-id': TEST_USER } });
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

      const result = await getItem({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: '1' },
      });
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.itemId).toBe('1');
      expect(body.estimate.estimatedDepletionDate).toBeDefined();
    });

    it('getItemは品目が無ければ404を返す', async () => {
      ddbMock.on(GetCommand, { TableName: ITEMS_TABLE }).resolves({});
      const result = await getItem({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'missing' },
      });
      expect(result.statusCode).toBe(404);
    });

    it('getItemは家族権限が無ければ403を返す', async () => {
      const result = await getItem({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: '1' },
        queryStringParameters: { userId: 'someone-else' },
      });
      expect(result.statusCode).toBe(403);
    });
  });

  describe('updateItem', () => {
    it('should update an item successfully and return updatedAt', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ name: 'Updated Name', currentStock: 10 }),
      };
      // ALL_OLD（変更前）を返す
      ddbMock.on(UpdateCommand).resolves({ Attributes: { name: 'Old Name', currentStock: 4 } });
      ddbMock.on(PutCommand).resolves({});

      const result = await updateItem(event);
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
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({}),
      };
      const result = await updateItem(event);
      expect(result.statusCode).toBe(400);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(UpdateCommand).rejects(new Error('DynamoDB Error'));
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ name: 'New' }),
      };
      const result = await updateItem(event);
      expect(result.statusCode).toBe(500);
    });
  });

  describe('deleteItem', () => {
    it('should delete an item successfully', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
      };
      ddbMock.on(DeleteCommand).resolves({});
      ddbMock.on(QueryCommand).resolves({ Items: [] });

      const result = await deleteItem(event);
      expect(result.statusCode).toBe(204);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(DeleteCommand).rejects(new Error('DynamoDB Error'));
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
      };
      const result = await deleteItem(event);
      expect(result.statusCode).toBe(500);
    });

    // issue #720: 家族の在庫への品目追加・家族品目の削除
    it('家族権限ありでPOST /items?userId=すると所有者のキーで保存される', async () => {
      process.env.FAMILIES_TABLE_NAME = 'families';
      ddbMock.on(GetCommand).resolves({ Item: { userId: 'me', familyUserId: 'family-1' } });
      ddbMock.on(PutCommand).resolves({});
      const result = await createItem({
        headers: { 'x-user-id': 'me' },
        queryStringParameters: { userId: 'family-1' },
        body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
      });
      expect(result.statusCode).toBe(201);
      expect(JSON.parse(result.body).userId).toBe('family-1');
      const puts = ddbMock.commandCalls(PutCommand).map((c) => c.args[0].input.Item);
      expect(puts[0].userId).toBe('family-1');
      expect(puts[1]).toMatchObject({ userId: 'family-1', actorUserId: 'me', type: 'creation' });
    });

    it('家族権限なしでPOST /items?userId=すると403で保存しない', async () => {
      process.env.FAMILIES_TABLE_NAME = 'families';
      ddbMock.on(GetCommand).resolves({});
      ddbMock.on(PutCommand).resolves({});
      const result = await createItem({
        headers: { 'x-user-id': 'me' },
        queryStringParameters: { userId: 'stranger' },
        body: JSON.stringify({ name: 'Test Item', unit: 'pcs' }),
      });
      expect(result.statusCode).toBe(403);
      expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
    });

    it('DELETEに他人のuserIdを付けると403で削除が呼ばれない', async () => {
      ddbMock.on(DeleteCommand).resolves({});
      const result = await deleteItem({
        headers: { 'x-user-id': 'me' },
        pathParameters: { itemId: 'item-1' },
        queryStringParameters: { userId: 'family-1' },
      });
      expect(result.statusCode).toBe(403);
      expect(JSON.parse(result.body).message).toBe('Only the owner can delete this item');
      expect(ddbMock.commandCalls(DeleteCommand)).toHaveLength(0);
    });

    it('存在しない品目のDELETEは404', async () => {
      const error = new Error('conditional');
      error.name = 'ConditionalCheckFailedException';
      ddbMock.on(DeleteCommand).rejects(error);
      const result = await deleteItem({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'missing' },
      });
      expect(result.statusCode).toBe(404);
    });

    it('削除時に履歴も25件ずつバッチ削除される', async () => {
      ddbMock.on(DeleteCommand).resolves({});
      const history = Array.from({ length: 26 }, (_, i) => ({
        itemId: 'item-1', date: `2023-01-01T00:00:${String(i).padStart(2, '0')}.000Z`,
      }));
      ddbMock.on(QueryCommand).resolves({ Items: history });
      ddbMock.on(BatchWriteCommand).resolves({});
      const result = await deleteItem({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
      });
      expect(result.statusCode).toBe(204);
      const batches = ddbMock.commandCalls(BatchWriteCommand);
      expect(batches).toHaveLength(2);
      const sizes = batches.map((c) => Object.values(c.args[0].input.RequestItems)[0].length);
      expect(sizes).toEqual([25, 1]);
    });
  });

  describe('addStock', () => {
    it('should add stock successfully for user and return updatedAt', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ quantity: 5, memo: 'Buy' }),
      };

      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({ Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 5 } });

      const result = await addStock(event);

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body).updatedAt).toBe('2023-01-01T12:00:00.000Z');

      // 履歴追加と在庫更新は1トランザクション（issue #721）
      const transactItems = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
      expect(transactItems).toHaveLength(2);
      expect(transactItems[0].Put.Item.userId).toBe(TEST_USER);
      expect(transactItems[0].Put.ConditionExpression).toBe('attribute_not_exists(itemId)');
      expect(transactItems[1].Update.Key.userId).toBe(TEST_USER);
      expect(transactItems[1].Update.ConditionExpression).toBe('attribute_exists(itemId)');
    });

    it('should return 400 if quantity is missing or invalid', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ quantity: 0 }),
      };
      const result = await addStock(event);
      expect(result.statusCode).toBe(400);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(TransactWriteCommand).rejects(new Error('DynamoDB Error'));
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ quantity: 5 }),
      };
      const result = await addStock(event);
      expect(result.statusCode).toBe(500);
    });
  });

  describe('consumeStock', () => {
    it('should consume stock successfully for user and update averageConsumptionRate', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ quantity: 2 }),
      };

      // 消費履歴のクエリをモック（平均消費ペース計算用）
      ddbMock.on(QueryCommand).resolves({
        Items: [
          { date: '2022-12-25T12:00:00Z', quantity: 1, type: 'consumption', userId: TEST_USER },
          { date: '2022-12-30T12:00:00Z', quantity: 1, type: 'consumption', userId: TEST_USER }
        ]
      });
      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 3,
          averageConsumptionRate: 0.4
        }
      });

      const result = await consumeStock(event);

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.averageConsumptionRate).toBeDefined();
      expect(body.updatedAt).toBe('2023-01-01T12:00:00.000Z');

      const transactItems = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
      expect(transactItems[0].Put.Item.userId).toBe(TEST_USER);
      expect(transactItems[1].Update.ExpressionAttributeValues[':rate']).toBeDefined();
      expect(transactItems[1].Update.ConditionExpression)
        .toBe('attribute_exists(itemId) AND currentStock >= :q');
    });

    it('should set averageConsumptionRate to 0 when not enough history', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ quantity: 2 }),
      };

      // 消費履歴が少ない場合
      ddbMock.on(QueryCommand).resolves({ Items: [] });
      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 3,
          averageConsumptionRate: 0
        }
      });

      const result = await consumeStock(event);
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.averageConsumptionRate).toBe(0);
    });

    it('should return 400 if quantity is missing or invalid', async () => {
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ quantity: -1 }),
      };
      const result = await consumeStock(event);
      expect(result.statusCode).toBe(400);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(QueryCommand).resolves({ Items: [] });
      ddbMock.on(TransactWriteCommand).rejects(new Error('DynamoDB Error'));
      const event = {
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        body: JSON.stringify({ quantity: 2 }),
      };
      const result = await consumeStock(event);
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
    const event = (body) => ({
      headers: { 'x-user-id': TEST_USER },
      pathParameters: { itemId: 'item-1' },
      body: JSON.stringify(body),
    });

    it('存在しない品目への追加は404', async () => {
      ddbMock.on(TransactWriteCommand).rejects(canceled([
        { Code: 'None' }, { Code: 'ConditionalCheckFailed' },
      ]));
      const result = await addStock(event({ quantity: 1 }));
      expect(result.statusCode).toBe(404);
    });

    it('在庫不足の消費は409', async () => {
      ddbMock.on(QueryCommand).resolves({ Items: [] });
      ddbMock.on(TransactWriteCommand).rejects(canceled([
        { Code: 'None' },
        { Code: 'ConditionalCheckFailed', Item: { itemId: { S: 'item-1' } } },
      ]));
      const result = await consumeStock(event({ quantity: 99 }));
      expect(result.statusCode).toBe(409);
      expect(JSON.parse(result.body).message).toBe('Insufficient stock');
    });

    it('クライアント指定日時の履歴キー衝突は409', async () => {
      ddbMock.on(TransactWriteCommand).rejects(canceled([
        { Code: 'ConditionalCheckFailed' }, { Code: 'None' },
      ]));
      const result = await addStock(event({ quantity: 1, date: '2023-01-01T00:00:00.000Z' }));
      expect(result.statusCode).toBe(409);
      expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(1);
    });

    it('サーバー生成日時の衝突は1ミリ秒進めて再試行する', async () => {
      ddbMock.on(TransactWriteCommand)
        .rejectsOnce(canceled([{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }]))
        .resolves({});
      ddbMock.on(GetCommand).resolves({ Item: { userId: TEST_USER, itemId: 'item-1', currentStock: 1 } });
      const result = await addStock(event({ quantity: 1 }));
      expect(result.statusCode).toBe(200);
      const calls = ddbMock.commandCalls(TransactWriteCommand);
      expect(calls).toHaveLength(2);
      const dates = calls.map((c) => c.args[0].input.TransactItems[0].Put.Item.date);
      expect(new Date(dates[1]) - new Date(dates[0])).toBe(1);
    });

    it('存在しない品目のupdateItemは404', async () => {
      const error = new Error('conditional');
      error.name = 'ConditionalCheckFailedException';
      ddbMock.on(UpdateCommand).rejects(error);
      const result = await updateItem({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'missing' },
        body: JSON.stringify({ name: '新しい名前' }),
      });
      expect(result.statusCode).toBe(404);
      expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
    });
  });

  describe('getConsumptionHistory', () => {
    it('should return history successfully', async () => {
      const mockHistory = [{ historyId: 'h1', itemId: 'item-1', type: 'consumption', date: '2023-01-01T12:00:00Z', userId: TEST_USER }];
      ddbMock.on(QueryCommand).resolves({ Items: mockHistory });

      const result = await getConsumptionHistory({ 
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' } 
      });

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body)).toEqual(mockHistory);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(QueryCommand).rejects(new Error('DynamoDB Error'));
      const result = await getConsumptionHistory({ 
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' } 
      });
      expect(result.statusCode).toBe(500);
    });
  });

  describe('getEstimatedDepletionDate', () => {
    it('should estimate depletion date using averageConsumptionRate', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 10,
          averageConsumptionRate: 2.0 // 1日2個消費
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeDefined();
      expect(body.dailyConsumption).toBe(2);
      expect(body.currentStock).toBe(10);

      const getCall = ddbMock.calls().find(c => c.args[0] instanceof GetCommand);
      expect(getCall.args[0].input.Key.userId).toBe(TEST_USER);
    });

    it('should estimate depletion date based on reference date when date parameter is provided', async () => {
      const referenceDate = '2023-01-05T12:00:00Z';
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 10,
          averageConsumptionRate: 2.0 // 1日2個消費
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        queryStringParameters: { date: referenceDate }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeDefined();
      // 基準日2023-01-05時点の予測在庫: 10 - (2 * 4日) = 2
      // 残り日数: 2 / 2 = 1日
      // 在庫切れ予定日: 2023-01-05 + 1日 = 2023-01-06
      expect(body.estimatedDepletionDate).toBe('2023-01-06T12:00:00.000Z');
      expect(body.dailyConsumption).toBe(2);
      expect(body.currentStock).toBe(10);
      expect(body.stockPercentage).toBe(10); // 2/20 = 10%
      expect(body.lastPurchaseQuantity).toBe(20);
    });

    it('should include predictedStock based on reference date', async () => {
      const referenceDate = '2023-01-05T12:00:00Z'; // 1/1から4日後
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 10,
          averageConsumptionRate: 2.0 // 1日2個消費
        }
      });
      // 履歴のモック（1/1 12:00に更新）
      ddbMock.on(QueryCommand).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z', userId: TEST_USER }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        queryStringParameters: { date: referenceDate }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      // 10 - (2.0 * 4日) = 2
      expect(body.predictedStock).toBe(2);
    });

    it('should use current date when invalid date parameter is provided', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 10,
          averageConsumptionRate: 2.0 // 1日2個消費
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' },
        queryStringParameters: { date: 'invalid-date' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeDefined();
      // 基準日が現在日付（2023-01-01T12:00:00Z） + 10/2 = 5日 = 2023-01-06T12:00:00Z
      expect(body.estimatedDepletionDate).toBe('2023-01-06T12:00:00.000Z');
      expect(body.dailyConsumption).toBe(2);
      expect(body.currentStock).toBe(10);
    });

    it('should return null estimate when averageConsumptionRate is 0', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 10,
          averageConsumptionRate: 0
        }
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeNull();
      expect(body.dailyConsumption).toBe(0);
      expect(body.message).toContain('No consumption data available');
    });

    it('should return null estimate when averageConsumptionRate is not set', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-1',
          currentStock: 10
          // averageConsumptionRate が未設定
        }
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeNull();
      expect(body.dailyConsumption).toBe(0);
    });

    it('should return 404 if item is not found', async () => {
      ddbMock.on(GetCommand).resolves({ Item: null });
      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-nonexistent' }
      });
      expect(result.statusCode).toBe(404);
    });

    it('should return 500 if dynamoDB fails', async () => {
      ddbMock.on(GetCommand).rejects(new Error('DynamoDB Error'));
      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-1' }
      });
      expect(result.statusCode).toBe(500);
    });
  });

  describe('Stock Prediction Tests based on test-strategy-stock-prediction.md', () => {
    it('should return stock percentage based on last update when no purchase history exists', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-update-only',
          currentStock: 9,
          averageConsumptionRate: 1.0,
          updatedAt: '2023-01-02T12:00:00Z'
        }
      });
      
      // History: Update (stock=10) -> Consumption (1) -> Current (9)
      // Reverse order (newest first): Consumption, Update
      const mockHistory = [
        { 
          type: 'consumption', 
          quantity: 1, 
          date: '2023-01-02T12:00:00Z', 
          userId: TEST_USER 
        },
        {
          type: 'update',
          quantity: 10,
          newStock: 10,
          date: '2023-01-01T12:00:00Z',
          userId: TEST_USER
        }
      ];

      ddbMock.on(QueryCommand).callsFake((params) => {
        // Purchase history query uses :type = "purchase"
        if (params.ExpressionAttributeValues && params.ExpressionAttributeValues[':type'] === 'purchase') {
          return { Items: [] };
        }
        return { Items: mockHistory };
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-update-only' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      
      // Predicted stock should be ~9
      // Baseline calculation:
      // 1. Start 9.
      // 2. Consumption (1). temp = 10.
      // 3. Update. Baseline = 10.
      // 4. Percentage = 9 / 10 = 90%.
      
      expect(body.stockPercentage).toBe(90);
    });

    it('should predict depletion in 10 days for simple consumption case (currentStock: 10, dailyConsumption: 1)', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-simple',
          currentStock: 10,
          averageConsumptionRate: 1.0
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-simple' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeDefined();
      // T0 (2023-01-01T12:00:00Z) + 10日 = 2023-01-11T12:00:00Z
      expect(body.estimatedDepletionDate).toBe('2023-01-11T12:00:00.000Z');
      expect(body.dailyConsumption).toBe(1);
      expect(body.currentStock).toBe(10);
    });

    it('should predict depletion in 3 days for low stock case (currentStock: 3, dailyConsumption: 1)', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-low',
          currentStock: 3,
          averageConsumptionRate: 1.0
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-low' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBe('2023-01-04T12:00:00.000Z'); // T0 + 3日
      expect(body.dailyConsumption).toBe(1);
      expect(body.currentStock).toBe(3);
    });

    it('should predict depletion in ~10 days for variable consumption case (currentStock: 10, averageConsumption: 1)', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-variable',
          currentStock: 10,
          averageConsumptionRate: 1.0 // 変動平均
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-variable' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBe('2023-01-11T12:00:00.000Z'); // ±1日許容だが平均1.0なので10日
      expect(body.dailyConsumption).toBe(1);
      expect(body.currentStock).toBe(10);
    });

    it('should recalculate after mid-term replenishment (currentStock: 15, dailyConsumption: 1)', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-replenish',
          currentStock: 15,
          averageConsumptionRate: 1.0
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-replenish' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBe('2023-01-16T12:00:00.000Z'); // T0 + 15日
      expect(body.dailyConsumption).toBe(1);
      expect(body.currentStock).toBe(15);
    });

    it('should handle provisional case (no consumption history)', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-provisional',
          currentStock: 10
          // averageConsumptionRate 未設定（provisional）
        }
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-provisional' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeNull();
      expect(body.dailyConsumption).toBe(0);
      expect(body.message).toContain('No consumption data available');
    });

    it('should handle zero consumption case (consumption=0)', async () => {
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-zero',
          currentStock: 10,
          averageConsumptionRate: 0
        }
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-zero' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeNull();
      expect(body.dailyConsumption).toBe(0);
      expect(body.message).toContain('No consumption data available');
    });

    it('should handle long-term input stop case (low reliability)', async () => {
      // 入力停止の場合、averageConsumptionRateは低い値になるはずだが、
      // 現在の実装では履歴に基づいて計算されるため、テストでは既存のロジックを使用
      ddbMock.on(GetCommand).resolves({
        Item: {
          userId: TEST_USER,
          itemId: 'item-stopped',
          currentStock: 10,
          averageConsumptionRate: 0.1 // 古いデータによる低い消費率
        }
      });
      // 購入履歴のモック
      ddbMock.on(QueryCommand, { TableName: HISTORY_TABLE }).resolves({
        Items: [
          { quantity: 20, type: 'purchase', date: '2023-01-01T12:00:00Z' }
        ]
      });

      const result = await getEstimatedDepletionDate({
        headers: { 'x-user-id': TEST_USER },
        pathParameters: { itemId: 'item-stopped' }
      });

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.estimatedDepletionDate).toBeDefined();
      // 10 / 0.1 = 100日後
      expect(body.estimatedDepletionDate).toBe('2023-04-11T12:00:00.000Z');
      expect(body.dailyConsumption).toBe(0.1);
      expect(body.currentStock).toBe(10);
    });
  });

  describe('reportClientError', () => {
    it('正常なペイロードを受け取るとCloudWatch Logsへ記録し200を返す', async () => {
      const result = await reportClientError({
        body: JSON.stringify({
          message: 'TypeError: foo is not a function',
          stack: 'TypeError: foo is not a function\n  at App',
          componentStack: 'in App',
          url: 'https://example.com/uchi-stock/user-1',
        }),
      });

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body).message).toBe('Error reported successfully');
    });

    it('messageが無い不正な入力の場合は400を返す', async () => {
      const result = await reportClientError({
        body: JSON.stringify({ stack: 'stack only' }),
      });

      expect(result.statusCode).toBe(400);
    });

    it('リクエストボディが無い場合は400を返す', async () => {
      const result = await reportClientError({});

      expect(result.statusCode).toBe(400);
    });
  });
  describe('入力検証 (issue #718)', () => {
    const WRITE_COMMANDS = [PutCommand, UpdateCommand, DeleteCommand, BatchWriteCommand, TransactWriteCommand];
    const expectRejectedWithoutWrite = (result) => {
      expect(result.statusCode).toBe(400);
      for (const command of WRITE_COMMANDS) {
        expect(ddbMock.commandCalls(command)).toHaveLength(0);
      }
    };
    const buildEvent = (body) => ({
      headers: { 'x-user-id': TEST_USER },
      pathParameters: { itemId: 'item-1' },
      body: JSON.stringify(body),
    });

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
      expectRejectedWithoutWrite(await addStock(buildEvent(body)));
    });

    it.each(invalidStockChanges)('consumeStock: %sの場合は400で書き込まない', async (_label, body) => {
      expectRejectedWithoutWrite(await consumeStock(buildEvent(body)));
    });

    it.each([
      ['nameが空白のみ', { name: '   ', unit: '個' }],
      ['nameが101文字', { name: 'あ'.repeat(101), unit: '個' }],
      ['nameが文字列以外', { name: 123, unit: '個' }],
      ['unitが空白のみ', { name: '米', unit: '   ' }],
      ['unitが21文字', { name: '米', unit: 'あ'.repeat(21) }],
      ['unitが文字列以外', { name: '米', unit: true }],
    ])('createItem: %sの場合は400で書き込まない', async (_label, body) => {
      expectRejectedWithoutWrite(await createItem(buildEvent(body)));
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
      expectRejectedWithoutWrite(await updateItem(buildEvent(body)));
    });

    it('addStock: dateはISO形式へ正規化して保存する', async () => {
      ddbMock.on(TransactWriteCommand).resolves({});
      ddbMock.on(GetCommand).resolves({ Item: { itemId: 'item-1', currentStock: 1 } });
      const result = await addStock(buildEvent({ quantity: 1, date: '2022-12-31' }));
      expect(result.statusCode).toBe(200);
      const [{ Put }] = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
      expect(Put.Item.date).toBe('2022-12-31T00:00:00.000Z');
    });
  });
});
