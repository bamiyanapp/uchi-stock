// 全レスポンス共通のCORSヘッダー
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Credentials": true,
};

class HttpError extends Error {
  constructor(statusCode, message, detail = null) {
    super(message);
    this.statusCode = statusCode;
    this.name = "HttpError";
    this.detail = detail;
  }
}

/**
 * CORSヘッダー付きの成功レスポンスを生成する。
 */
const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: CORS_HEADERS,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

/**
 * パスパラメータから`itemId`を取得する。無い場合はHttpError(400)を投げる。
 */
const requireItemId = (event) => {
  const { itemId } = event.pathParameters || {};
  if (!itemId) {
    throw new HttpError(400, "itemId is required");
  }
  return itemId;
};

/**
 * リクエストボディをJSONとしてパースする。
 * ボディが無い、またはJSONとして不正な場合はHttpErrorを投げる。
 */
const parseJsonBody = (event) => {
  if (!event.body) {
    throw new HttpError(400, "Request body is missing");
  }
  try {
    return JSON.parse(event.body);
  } catch {
    throw new HttpError(400, "Invalid JSON in request body");
  }
};

/**
 * 共通のエラーレスポンス生成（issue #731）。
 * サーバー内部の情報（例外文・内部の関数名・スタック）を応答へ含めない。
 * HttpError以外（500）は固定文だけを返し、HttpErrorはmessageと、
 * 明示的に渡したdetailだけを返す。詳細はログにのみ出す。
 */
const errorResponse = (error, context = "") => {
  console.error(`[errorResponse] ${context}:`, error);
  if (!(error instanceof HttpError)) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ message: "Internal Server Error" }),
    };
  }
  return {
    statusCode: error.statusCode,
    headers: CORS_HEADERS,
    body: JSON.stringify({
      message: error.message,
      ...(error.detail ? { detail: error.detail } : {}),
    }),
  };
};

module.exports = {
  CORS_HEADERS,
  HttpError,
  jsonResponse,
  requireItemId,
  parseJsonBody,
  errorResponse,
};
