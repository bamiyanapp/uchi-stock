import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { useUser } from "../contexts/UserContext";
import { ArrowLeft, Copy, Check, RefreshCw } from "lucide-react";
import type { FamilyMember } from "../types";
import Header from "./Header";
import { useApi, ApiError } from "../api";

const FamilyInvite = () => {
  const { userId, login, loading: authLoading } = useUser();
  const apiFetch = useApi();
  const [invitationToken, setInvitationToken] = useState("");
  const [families, setFamilies] = useState<FamilyMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copySuccess, setCopySuccess] = useState("");
  // 共有解除の2段階確認の対象（issue #728）
  const [confirmingRemovalId, setConfirmingRemovalId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const fetchFamilies = useCallback(async (signal?: AbortSignal) => {
    if (!userId || userId === 'pending' || userId === 'test-user') return;
    try {
      const data = await apiFetch<FamilyMember[]>("/families", { signal });
      if (signal?.aborted) return;
      setFamilies(data);
    } catch (err) {
      if (signal?.aborted) return;
      console.error("Failed to fetch families", err);
    }
  }, [userId, apiFetch]);

  useEffect(() => {
    const controller = new AbortController();
    const initialFetch = async () => {
      await fetchFamilies(controller.signal);
    };

    initialFetch();
    return () => controller.abort();
  }, [fetchFamilies]);

  const createInvitation = async () => {
    setLoading(true);
    setError("");
    setCopySuccess("");
    try {
      const data = await apiFetch<{ invitationToken: string }>("/invitations", {
        method: "POST",
      });
      setInvitationToken(data.invitationToken);
    } catch (err) {
      const message =
        err instanceof ApiError && err.message !== `HTTP ${err.status}`
          ? err.message
          : "招待URLの発行に失敗しました";
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const removeFamily = async (member: FamilyMember) => {
    setRemovingId(member.userId);
    setError("");
    try {
      await apiFetch(`/families/${member.userId}`, { method: "DELETE" });
      setConfirmingRemovalId(null);
      await fetchFamilies();
    } catch (err) {
      console.error("Failed to remove family member", err);
      setError("共有の解除に失敗しました。時間をおいてもう一度お試しください。");
    } finally {
      setRemovingId(null);
    }
  };

  const invitationUrl = invitationToken 
    ? `${window.location.origin}${import.meta.env.BASE_URL || "/"}invite/${invitationToken}`
    : "";

  const copyToClipboard = () => {
    navigator.clipboard.writeText(invitationUrl);
    setCopySuccess("コピーしました！");
    setTimeout(() => setCopySuccess(""), 3000);
  };

  const isLoggedIn = Boolean(userId) && userId !== "pending" && userId !== "test-user";

  if (!authLoading && !isLoggedIn) {
    return (
      <>
        <Header />
        <div className="container py-4 text-center">
          <h1 className="h3 mb-4">家族を招待・管理</h1>
          <p className="mb-4">家族の招待・管理にはログインが必要です。</p>
          <button className="btn btn-primary btn-lg" onClick={() => login()}>
            Googleでログインする
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <Header />
      <div className="container py-4">
      <div className="d-flex align-items-center mb-4">
        <Link to={`/${userId}`} className="btn btn-outline-secondary d-flex align-items-center gap-2 me-3">
          <ArrowLeft size={18} />
          戻る
        </Link>
        <h1 className="h3 mb-0">家族を招待・管理</h1>
      </div>

      <div className="card mb-4 border-0 shadow-sm">
        <div className="card-body">
          <h2 className="h5 card-title mb-3">家族を招待する</h2>
          <p className="card-text text-muted small">
            招待URLを発行して家族に送ってください。相手がURLを開いてログインすると、お互いの在庫が共有されます。
          </p>
          
          {!invitationToken ? (
            <button 
              className="btn btn-primary d-flex align-items-center gap-2" 
              onClick={createInvitation}
              disabled={loading}
            >
              {loading && <span className="spinner-border spinner-border-sm" role="status"><span className="visually-hidden">発行中...</span></span>}
              招待URLを発行する
            </button>
          ) : (
            <div>
              <div className="input-group mb-2">
                <input 
                  type="text" 
                  className="form-control" 
                  value={invitationUrl} 
                  readOnly 
                  aria-label="招待URL"
                />
                <button 
                  className="btn btn-outline-primary d-flex align-items-center gap-1" 
                  onClick={copyToClipboard}
                >
                  {copySuccess ? <Check size={16} /> : <Copy size={16} />}
                  コピー
                </button>
              </div>
              {/* 後から追加した通知領域は読み上げられないことがあるため、領域は常に置き、中身だけを変える */}
              <div role="status">
                {copySuccess && <div className="text-success small mb-3">{copySuccess}</div>}
              </div>
              <button 
                className="btn btn-link btn-sm p-0 d-flex align-items-center gap-1" 
                onClick={() => setInvitationToken("")}
              >
                <RefreshCw size={14} />
                新しく発行する
              </button>
            </div>
          )}
          {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
        </div>
      </div>

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <h2 className="h5 card-title mb-3">登録済みの家族</h2>
          {families.length === 0 ? (
            <p className="text-muted small mb-0">まだ家族は登録されていません。</p>
          ) : (
            <ul className="list-group list-group-flush">
              {families.map(member => (
                <li key={member.userId} className="list-group-item d-flex align-items-center px-0">
                  {member.photoURL ? (
                    <img 
                      src={member.photoURL} 
                      alt={member.displayName} 
                      className="rounded-circle me-3"
                      style={{ width: "40px", height: "40px" }}
                    />
                  ) : (
                    <div 
                      className="rounded-circle bg-secondary d-flex align-items-center justify-content-center me-3 text-white"
                      style={{ width: "40px", height: "40px" }}
                    >
                      {member.displayName.charAt(0)}
                    </div>
                  )}
                  <div className="flex-grow-1">
                    <div className="fw-bold">{member.displayName}</div>
                    <div className="text-muted small">{member.email}</div>
                  </div>
                  {confirmingRemovalId === member.userId ? (
                    <div className="text-end">
                      <div className="small mb-2">
                        {member.displayName}さんとの共有を解除します。お互いの在庫が見られなくなります。
                      </div>
                      <button
                        className="btn btn-danger btn-sm me-2"
                        onClick={() => removeFamily(member)}
                        disabled={removingId === member.userId}
                      >
                        解除する
                      </button>
                      <button
                        className="btn btn-outline-secondary btn-sm"
                        onClick={() => setConfirmingRemovalId(null)}
                        disabled={removingId === member.userId}
                      >
                        やめる
                      </button>
                    </div>
                  ) : (
                    <button
                      className="btn btn-outline-danger btn-sm"
                      onClick={() => setConfirmingRemovalId(member.userId)}
                    >
                      共有を解除
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      </div>
    </>
  );
};

export default FamilyInvite;
