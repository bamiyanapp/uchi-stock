import { describe, it, expect } from 'vitest';
import { reportClientError } from './handler';
import { setupHandlerTest } from './test-helpers';

describe('reportClientError', () => {
  setupHandlerTest();

  it('正常なペイロードを受け取るとCloudWatch Logsへ記録し200を返す', async () => {
    const payload = {
      message: 'TypeError: foo is not a function',
      stack: 'TypeError: foo is not a function\n  at App',
      componentStack: 'in App',
      url: 'https://example.com/uchi-stock/user-1',
    };

    const result = await reportClientError({ body: JSON.stringify(payload) });

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).message).toBe('Error reported successfully');
    expect(console.error).toHaveBeenCalledWith('[ClientError]', payload);
  });

  it('messageが無い不正な入力の場合は400を返す', async () => {
    const result = await reportClientError({ body: JSON.stringify({ stack: 'stack only' }) });
    expect(result.statusCode).toBe(400);
  });

  it('リクエストボディが無い場合は400を返す', async () => {
    const result = await reportClientError({});
    expect(result.statusCode).toBe(400);
  });
});
