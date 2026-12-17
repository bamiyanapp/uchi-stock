import { describe, it, expect, vi } from 'vitest';
const { HttpError, errorResponse } = require('./http-helpers');

// issue #731: 応答ボディへサーバー内部の情報を含めないことを固定する
describe('errorResponse', () => {
  it('想定外の例外（500）は固定文だけを返し、例外文を含めない', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = errorResponse(new Error('DynamoDB table secret-table in ap-northeast-1 failed'), 'getItems');
    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body)).toEqual({ message: 'Internal Server Error' });
    expect(res.body).not.toContain('secret-table');
    expect(res.body).not.toContain('getItems');
  });

  it('HttpErrorはmessageと明示したdetailだけを返す', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = errorResponse(new HttpError(401, 'Unauthorized', 'Authorization header is missing'), 'getUserId');
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body)).toEqual({
      message: 'Unauthorized',
      detail: 'Authorization header is missing',
    });
  });

  it('detailの無いHttpErrorはmessageだけを返す', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = errorResponse(new HttpError(400, 'itemId is required'));
    expect(JSON.parse(res.body)).toEqual({ message: 'itemId is required' });
  });
});
