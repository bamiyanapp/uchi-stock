import { ApiError } from "./api";

// サーバーの内部メッセージ（英語の例外文など）を画面へ出さず、
// 状態に応じた日本語の案内へ変換する（issue #724）。
// 元のエラーは呼び出し側でconsole.errorへ残すこと。
export function toUserMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 0:
        return "通信に失敗しました。電波状況を確認して、もう一度お試しください。";
      case 401:
        return "ログインの有効期限が切れました。もう一度ログインしてください。";
      case 403:
        return "この操作を行う権限がありません。";
      case 404:
        return "対象が見つかりませんでした。既に削除された可能性があります。";
      case 409:
        return "他の人が先に更新した可能性があります。最新の状態を確認してください。";
      case 400:
        return "入力内容に問題があります。内容を確認して、もう一度お試しください。";
      case 429:
        return "アクセスが集中しています。少し時間をおいて、もう一度お試しください。";
      default:
        break;
    }
  }
  return "サーバーでエラーが発生しました。時間をおいてもう一度お試しください。";
}
