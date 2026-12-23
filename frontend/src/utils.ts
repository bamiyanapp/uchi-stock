// `userId`が指定されている場合のみ`?userId=...`クエリを付与する。
// ネストしたテンプレートリテラル（sonarjs/no-nested-template-literals）を
// 避けるための共通ヘルパー（issue #633）。
export function appendUserIdQuery(path: string, userId: string | null | undefined): string {
  if (!userId) return path;
  // userIdに「&」「#」等が含まれても別のパラメータやフラグメントとして
  // 解釈されないよう符号化し、既にクエリがあるパスでは「&」でつなぐ。
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}userId=${encodeURIComponent(userId)}`;
}
