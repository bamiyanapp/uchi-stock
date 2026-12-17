import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { useUser } from "../contexts/UserContext";
import { ArrowLeft, Copy, Check, RefreshCw } from "lucide-react";
import type { FamilyMember } from "../types";
import Header from "./Header";

const FamilyInvite = () => {
  const { userId, getIdToken, login, loading: authLoading } = useUser();
  const [invitationToken, setInvitationToken] = useState("");
  const [families, setFamilies] = useState<FamilyMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copySuccess, setCopySuccess] = useState("");

  const API_URL = import.meta.env.VITE_API_URL || "https://u8ix9o2m78.execute-api.ap-northeast-1.amazonaws.com/dev";

  const fetchFamilies = useCallback(async () => {
    if (!userId || userId === 'pending' || userId === 'test-user') return;
    try {
      const token = await getIdToken();
      const response = await fetch(`${API_URL}/families`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (response.ok) {
        const data = await response.json();
        setFamilies(data);
      }
    } catch (err) {
      console.error("Failed to fetch families", err);
    }
  }, [userId, getIdToken, API_URL]);

  useEffect(() => {
    // fetchFamiliesは非同期関数で、setFamiliesの呼び出しはawait後（非同期）に発生する。
    // react-hooks/set-state-in-effectはこのマウント時fetchパターンを静的解析で
    // 誤検出する既知の課題があるため抑制する（issue #253参照）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchFamilies();
  }, [fetchFamilies]);

  const createInvitation = async () => {
    setLoading(true);
    setError("");
    setCopySuccess("");
    try {
      const token = await getIdToken();
      const response = await fetch(`${API_URL}/invitations`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        let errorMessage = "招待URLの発行に失敗しました";
        try {
          const errorData = await response.json();
          errorMessage = errorData.message || errorMessage;
        } catch (e) {
          console.error("Failed to parse error response", e);
        }
        throw new Error(errorMessage);
      }

      const data = await response.json();
      setInvitationToken(data.invitationToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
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
              {loading && <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>}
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
              {copySuccess && <div className="text-success small mb-3" role="status">{copySuccess}</div>}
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
                  <div>
                    <div className="fw-bold">{member.displayName}</div>
                    <div className="text-muted small">{member.email}</div>
                  </div>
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
