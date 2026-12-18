import { describe, it, expect, vi, afterEach } from 'vitest';
const { HttpError, errorResponse, corsHeaders, jsonResponse } = require('./http-helpers');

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

// issue #734: CORSは許可オリジンだけに限定し、Credentialsは返さない
describe('corsHeaders', () => {
  afterEach(() => {
    delete process.env.ALLOWED_ORIGINS;
  });

  it('許可オリジンのOriginをそのまま返す', () => {
    expect(corsHeaders({ headers: { origin: 'https://bamiyanapp.github.io' } })).toEqual({
      'Access-Control-Allow-Origin': 'https://bamiyanapp.github.io',
      Vary: 'Origin',
    });
    expect(corsHeaders({ headers: { Origin: 'http://localhost:5173' } })['Access-Control-Allow-Origin'])
      .toBe('http://localhost:5173');
  });

  it('許可外のオリジンには全許可もそのオリジンも返さない', () => {
    const headers = corsHeaders({ headers: { origin: 'https://evil.example' } });
    expect(headers['Access-Control-Allow-Origin']).toBe('https://bamiyanapp.github.io');
    expect(headers).not.toHaveProperty('Access-Control-Allow-Credentials');
  });

  it('Originが無い場合も既定の許可オリジンを返す', () => {
    expect(corsHeaders(null)['Access-Control-Allow-Origin']).toBe('https://bamiyanapp.github.io');
    expect(corsHeaders({})['Access-Control-Allow-Origin']).toBe('https://bamiyanapp.github.io');
  });

  it('ALLOWED_ORIGINSで上書きできる', () => {
    process.env.ALLOWED_ORIGINS = 'https://example.com, https://example.jp';
    expect(corsHeaders({ headers: { origin: 'https://example.jp' } })['Access-Control-Allow-Origin'])
      .toBe('https://example.jp');
    expect(corsHeaders({ headers: { origin: 'https://bamiyanapp.github.io' } })['Access-Control-Allow-Origin'])
      .toBe('https://example.com');
  });

  it('jsonResponse・errorResponseにも許可オリジンが付く', () => {
    const event = { headers: { origin: 'http://localhost:5173' } };
    expect(jsonResponse(200, {}, event).headers['Access-Control-Allow-Origin'])
      .toBe('http://localhost:5173');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(errorResponse(new HttpError(400, 'bad'), 'x', event).headers['Access-Control-Allow-Origin'])
      .toBe('http://localhost:5173');
  });
});
