const { buildClientErrorLogPayload } = require("./client-error-reporting"); // symlink
const { jsonResponse, parseJsonBody, errorResponse, HttpError } = require("./http-helpers");
const { checkClientErrorRateLimit } = require("./rate-limit");

/**
 * フロントエンドのErrorBoundaryが捕捉した未捕捉例外をCloudWatch Logsへ記録する。
 * 認証の無い公開エンドポイントのため、内容の真偽は検証できない前提とする
 * （dev-standards/docs/client-error-reporting-pattern.md参照）。
 */
exports.reportClientError = async (event) => {
  try {
    // 認証なしで呼べるため、送信元IPごとの日次上限を超えたら429で止める（issue #734）
    if (!(await checkClientErrorRateLimit(event))) {
      throw new HttpError(429, "Too many requests");
    }
    const body = parseJsonBody(event);
    const payload = buildClientErrorLogPayload(body);
    if (!payload) {
      throw new HttpError(400, "Invalid input");
    }

    console.error("[ClientError]", payload);

    return jsonResponse(200, { message: "Error reported successfully" }, event);
  } catch (error) {
    return errorResponse(error, "reportClientError", event);
  }
};
