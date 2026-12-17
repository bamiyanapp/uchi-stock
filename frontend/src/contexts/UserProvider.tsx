import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, setPersistence, browserLocalPersistence, type User } from 'firebase/auth';
import { auth } from '../firebaseConfig';
import { UserContext } from './UserContext';

// ホーム画面に追加したPWA（standalone表示）は、iOS SafariのITP
// （Intelligent Tracking Prevention）により、一定期間操作が無いと
// IndexedDB・localStorage等のスクリプト書き込み可能なストレージが
// 消去されることがある。Firebase AuthのセッションもIndexedDBへ永続化
// されているため、これに巻き込まれてログインセッションが意図せず
// 切れる（issue #326）。navigator.storage.persist()でブラウザに
//永続ストレージを要求することで、この自動消去の対象になりにくくする
// （Safari 15.2+でサポート、未対応環境ではAPI自体が存在しないため
// フィーチャー検出で無視する。付与されるかはブラウザの裁量であり
// 確実な保証ではない）
async function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch (error) {
    console.warn('[UserProvider] storage.persist() failed:', error);
  }
}

const isE2E = import.meta.env.MODE === 'test';
const isDev = import.meta.env.MODE === 'development';

export const UserProvider = ({ children }: { children: ReactNode }) => {
  const hasApiKey = !!auth.config?.apiKey && auth.config.apiKey !== "mock-api-key";
  const isSkipAuth = (isE2E || !hasApiKey) && import.meta.env.MODE !== 'test' && !isDev;
  const isTest = import.meta.env.MODE === 'test';

  const [userId, setUserId] = useState(isSkipAuth || isTest ? 'test-user' : 'pending');
  const [user, setUser] = useState<User | null>(null);

  const [loading, setLoading] = useState(!isSkipAuth);

  useEffect(() => {
    if (isSkipAuth) {
      return;
    }

    requestPersistentStorage();
    setPersistence(auth, browserLocalPersistence).catch((error) => {
      console.warn('[UserProvider] setPersistence failed:', error);
    });

    // IDトークンはstateへ保存しない。有効期限（1時間）を過ぎても
    // onAuthStateChangedは発火せず、失効したトークンを使い続けるため
    // （issue #716）。取得はgetIdTokenでリクエストのたびに行う。
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setLoading(true);
      if (currentUser) {
        setUser(currentUser);
        setUserId(currentUser.uid);
      } else {
        setUser(null);
        setUserId('test-user');
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [isSkipAuth]);

  const login = async () => {
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      return result.user;
    } catch (error) {
      console.error('[UserProvider] login error:', error);
      throw error;
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
      setUser(null);
      setUserId('test-user');
    } catch (error) {
      console.error('[UserProvider] logout error:', error);
    }
  };

  const getIdTokenFunc = useCallback(async (forceRefresh?: boolean) => {
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken(forceRefresh);
    }
    if (isSkipAuth || isTest) {
      return 'test-token';
    }
    return null;
  }, [isSkipAuth, isTest]);

  const value = {
    userId,
    setUserId,
    user,
    getIdToken: getIdTokenFunc,
    loading,
    login,
    logout,
  };

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
};
