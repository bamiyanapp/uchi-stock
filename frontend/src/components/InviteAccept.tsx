import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useUser } from "../contexts/UserContext";
import Header from "./Header";
import { useApi, ApiError } from "../api";

interface InvitationInfo {
  inviterDisplayName: string;
  inviterPhotoURL: string | null;
  isOwnInvitation: boolean;
  expiresAt: number;
}

// 招待URLを開いただけでは受諾しない（issue #727）。ログイン後に招待者を
// 表示し、「承認する」を押したときだけ受諾APIを呼ぶ。
const InviteAccept = () => {
  const { token } = useParams();
  const { userId, login } = useUser();
  const apiFetch = useApi();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [invitation, setInvitation] = useState<InvitationInfo | null>(null);
  const [error, setError] = useState("");
  const isLoggedIn = Boolean(userId) && userId !== "pending" && userId !== "test-user";

  const fetchInvitation = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const info = await apiFetch<InvitationInfo>(`/invitations/${token}`, { signal });
      if (signal.aborted) return;
      setInvitation(info);
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ApiError && err.status === 404) {
        setError("この招待は無効か、有効期限が切れています");
      } else {
        setError("招待の確認に失敗しました");
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [apiFetch, token]);

  useEffect(() => {
    if (!isLoggedIn) return;

    const controller = new AbortController();
    const initialFetch = async () => {
      await fetchInvitation(controller.signal);
    };

    initialFetch();
    return () => controller.abort();
  }, [isLoggedIn, fetchInvitation]);

  const acceptInvitation = async () => {
    setLoading(true);
    setError("");
    try {
      await apiFetch("/invitations/accept", {
        method: "POST",
        body: { invitationToken: token },
      });
      // 成功したら自分の在庫一覧へ（issue #733）
      navigate(`/${userId}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError("この招待は無効か、有効期限が切れています");
      } else {
        const message =
          err instanceof ApiError && err.message !== `HTTP ${err.status}`
            ? err.message
            : "招待の受諾に失敗しました";
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async () => {
    try {
      await login();
      // login() 成功後、userIdが更新され、useEffectで招待内容の確認が呼ばれる
    } catch {
      setError("ログインに失敗しました");
    }
  };

  const goHome = () => navigate(isLoggedIn ? `/${userId}` : "/?lp=1");

  const renderStatus = () => {
    // 確認中にログアウトすると取得は中断されloadingが残るため、ログイン中に限る
    if (loading && isLoggedIn) {
      return (
        <div className="py-4">
          <div className="spinner-border text-primary mb-3" role="status">
            <span className="visually-hidden">処理中...</span>
          </div>
          <p>招待を確認しています...</p>
        </div>
      );
    }

    if (error) {
      return (
        <div className="py-4">
          <div className="alert alert-danger mb-4">{error}</div>
          <button className="btn btn-primary" onClick={goHome}>
            ホームへ戻る
          </button>
        </div>
      );
    }

    if (!isLoggedIn) {
      return (
        <div className="py-4">
          <p className="mb-4">家族登録を完了するにはログインが必要です。</p>
          <button className="btn btn-primary btn-lg w-100" onClick={handleLogin}>
            Googleでログインして確認する
          </button>
        </div>
      );
    }

    if (!invitation) {
      return (
        <div className="py-4">
          <p>招待を確認しています...</p>
        </div>
      );
    }

    if (invitation.isOwnInvitation) {
      return (
        <div className="py-4">
          <p className="mb-4">自分が発行した招待です。共有したい相手にこのURLを送ってください。</p>
          <button className="btn btn-primary" onClick={goHome}>
            ホームへ戻る
          </button>
        </div>
      );
    }

    return (
      <div className="py-4">
        {invitation.inviterPhotoURL && (
          <img
            src={invitation.inviterPhotoURL}
            alt=""
            className="rounded-circle mb-3"
            style={{ width: "64px", height: "64px" }}
          />
        )}
        <p className="mb-3">
          {invitation.inviterDisplayName}さんから家族共有の招待が届いています
        </p>
        <p className="text-muted small mb-4">
          承認すると、お互いの在庫を見たり更新したりできるようになります
        </p>
        <div className="d-grid gap-2">
          <button className="btn btn-primary btn-lg" onClick={acceptInvitation}>
            承認する
          </button>
          <button className="btn btn-outline-secondary" onClick={goHome}>
            キャンセル
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <Header />
      <div className="container py-5 text-center">
        <div className="card shadow-sm mx-auto" style={{ maxWidth: "500px" }}>
          <div className="card-body p-5">
            <h1 className="h3 mb-4">家族への招待が届いています</h1>
            {renderStatus()}
          </div>
        </div>
      </div>
    </>
  );
};

export default InviteAccept;
