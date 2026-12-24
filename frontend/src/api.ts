import { useCallback } from "react";
import { useUser } from "./contexts/UserContext";

// APIの接続先はここだけに置く（issue #716）。以前は招待系画面だけ
// 別のAPI Gatewayを指すフォールバック値になっており、本番で招待の
// 発行・受諾・家族一覧が失敗している可能性があった。
export const API_BASE_URL =
  import.meta.env.VITE_API_URL ||
  "https://b974xlcqia.execute-api.ap-northeast-1.amazonaws.com/dev";

export class ApiError extends Error {
  status: number;
  detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export interface ApiAuth {
  userId: string; // 'pending' | 'test-user' | Firebase UID
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown; // 指定時はJSON化しContent-Typeを付与
  targetUserId?: string | null; // 指定時は ?userId= を付与
  query?: Record<string, string>;
  demo?: boolean; // trueなら常にtest-userとして呼ぶ
  signal?: AbortSignal; // 画面側から取得を中断するときに渡す
}

async function buildHeaders(
  auth: ApiAuth,
  options: ApiRequestOptions,
  forceRefresh: boolean
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.demo || auth.userId === "test-user") {
    headers["x-user-id"] = "test-user";
    return headers;
  }
  headers["x-user-id"] = auth.userId;
  // トークンはリクエストのたびに取得する。stateへ保存した値は
  // 有効期限（1時間）を過ぎても更新されず、401の原因になっていた。
  const token = await auth.getIdToken(forceRefresh);
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

async function requestOnce(
  auth: ApiAuth,
  path: string,
  options: ApiRequestOptions,
  forceRefresh: boolean
): Promise<Response> {
  const url = new URL(`${API_BASE_URL}${path}`);
  if (options.targetUserId) {
    url.searchParams.append("userId", options.targetUserId);
  }
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.append(key, value);
  }
  const headers = await buildHeaders(auth, options, forceRefresh);
  try {
    return await fetch(url.toString(), {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    throw new ApiError(0, error instanceof Error ? error.message : String(error));
  }
}

export async function apiFetch<T>(
  auth: ApiAuth,
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  let response = await requestOnce(auth, path, options, false);
  const isLoggedIn = !options.demo && auth.userId !== "test-user" && auth.userId !== "pending";
  if (response.status === 401 && isLoggedIn) {
    // 失効したトークンの可能性があるため、強制更新して1回だけ再試行する
    response = await requestOnce(auth, path, options, true);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      typeof data?.message === "string" ? data.message : `HTTP ${response.status}`,
      typeof data?.detail === "string" ? data.detail : undefined
    );
  }
  return data as T;
}

// useUser()の値を束縛したapiFetchを返す。getIdTokenの参照が
// レンダーごとに変わっても、返る関数の参照はuserIdが変わるまで安定する
// （呼び出し側のuseEffectが再実行され続けないようにするため）。
export function useApi() {
  const { userId, getIdToken } = useUser();
  return useCallback(
    <T>(path: string, options?: ApiRequestOptions): Promise<T> =>
      apiFetch<T>({ userId, getIdToken }, path, options),
    // getIdTokenはUserProvider側でuseCallback済みのため安定している
    [userId, getIdToken]
  );
}
