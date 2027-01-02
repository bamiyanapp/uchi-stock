import fs from 'fs';

// E2EでFirebaseのログイン済み状態を再現する（本番コードは変えない）。
// SDKが起動時に読むlocalStorageへ偽のユーザーを置き、ユーザー確認APIをモックする。

// APIキーは保存キー名に含まれる。重複して書かず、設定ファイルから読む。
const firebaseConfig = fs.readFileSync(new URL('../src/firebaseConfig.ts', import.meta.url), 'utf-8');
const apiKey = firebaseConfig.match(/apiKey:\s*"([^"]+)"/)[1];

const USER = { uid: 'e2e-user', email: 'e2e@example.com', displayName: 'E2Eユーザー' };

export async function loginAsE2EUser(page) {
  await page.route('**/identitytoolkit.googleapis.com/v1/accounts:lookup*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        users: [{ localId: USER.uid, email: USER.email, displayName: USER.displayName }],
      }),
    });
  });

  await page.addInitScript(({ key, user }) => {
    window.localStorage.setItem(`firebase:authUser:${key}:[DEFAULT]`, JSON.stringify({
      ...user,
      apiKey: key,
      appName: '[DEFAULT]',
      // SDKは下の2つがbooleanでないと、保存されたユーザーを黙って捨てる
      emailVerified: true,
      isAnonymous: false,
      stsTokenManager: {
        accessToken: 'e2e-access-token',
        refreshToken: 'e2e-refresh-token',
        expirationTime: Date.now() + 60 * 60 * 1000,
      },
    }));
  }, { key: apiKey, user: USER });
}
