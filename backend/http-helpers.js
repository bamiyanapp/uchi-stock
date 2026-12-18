// CORSの許可オリジン（issue #734）。本番のGitHub Pagesと、ローカル開発
// （frontendのdevサーバー）だけを許可する。環境変数ALLOWED_ORIGINS
// （カンマ区切り）で上書きできる。Cookieを使わないため
// Access-Control-Allow-Credentialsは返さない。
const DEFAULT_ALLOWED_ORIGINS = [
  "https://bamiyanapp.github.io",
  "http://localhost:5173",
];

const allowedOrigins = () => {
  const configured = process.env.ALLOWED_ORIGINS;
  if (!configured) return DEFAULT_ALLOWED_ORIGINS;
  const origins = configured.split(",").map((origin) => origin.trim()).filter(Boolean);
  return origins.length > 0 ? origins : DEFAULT_ALLOWED_ORIGINS;
};

// リクエストのOriginが許可一覧にあればその値を、無ければ先頭の許可
// オリジンを返す。許可外のオリジンからはブラウザが応答の読み取りを
// 止めるため、全許可（"*"）にはしない。
const corsHeaders = (event) => {
  const headers = (event && event.headers) || {};
  const origin = headers.origin || headers.Origin;
  const allowed = allowedOrigins();
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    Vary: "Origin",
  };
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
const jsonResponse = (statusCode, body, event) => ({
  statusCode,
  headers: corsHeaders(event),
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
const errorResponse = (error, context = "", event) => {
  console.error(`[errorResponse] ${context}:`, error);
  if (!(error instanceof HttpError)) {
    return {
      statusCode: 500,
      headers: corsHeaders(event),
      body: JSON.stringify({ message: "Internal Server Error" }),
    };
  }
  return {
    statusCode: error.statusCode,
    headers: corsHeaders(event),
    body: JSON.stringify({
      message: error.message,
      ...(error.detail ? { detail: error.detail } : {}),
    }),
  };
};

module.exports = {
  corsHeaders,
  HttpError,
  jsonResponse,
  requireItemId,
  parseJsonBody,
  errorResponse,
};
