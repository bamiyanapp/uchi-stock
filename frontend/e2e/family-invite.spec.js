import { test, expect } from './coverageFixture.js';
import { captureScreenshot } from './screenshot.js';
import { loginAsE2EUser } from './login.js';

test.describe('Family Invite', () => {
  // UserProviderはAPIキー未設定（E2E実行環境）の場合userIdを'test-user'に固定する。
  // FamilyInviteはuserId==='test-user'を「未ログイン」として扱い、招待の発行・
  // 家族一覧の取得を行わずログイン促進画面を表示する（issue #733。発行・一覧・
  // エラー表示の分岐はログイン済みユーザーが前提のため、E2Eでは再現できない）。
  test('should prompt login before managing family invitations', async ({ page }, testInfo) => {
    let familyApiCalled = false;
    await page.route('**/families', async (route) => {
      familyApiCalled = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });
    await page.route('**/invitations', async (route) => {
      familyApiCalled = true;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ invitationToken: 'test-invitation-token' }),
      });
    });

    await page.goto('./invite/manage');

    await expect(page.getByRole('heading', { name: '家族を招待・管理' })).toBeVisible();
    await expect(page.getByText('家族の招待・管理にはログインが必要です。')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Googleでログインする' })).toBeVisible();
    await expect(page.getByRole('button', { name: '招待URLを発行する' })).toHaveCount(0);
    expect(familyApiCalled).toBe(false);
    await captureScreenshot(page, testInfo, 'family-invite-login-prompt', '家族招待画面（未ログイン状態）');
  });
});

test.describe('Invite Accept', () => {
  // UserProviderはAPIキー未設定（E2E実行環境）の場合userIdを'test-user'に固定する。
  // InviteAcceptはuserId==='test-user'を「未ログイン」として扱い、受諾せず
  // ログイン促進画面を表示する（実際のFirebaseログインポップアップはE2Eで再現できない
  // ため、この「未ログイン状態の表示」までを検証範囲とする）
  test('should prompt login before accepting an invitation', async ({ page }, testInfo) => {
    await page.goto('./invite/some-invitation-token');

    await expect(page.getByText('家族への招待が届いています')).toBeVisible();
    await expect(page.getByText('家族登録を完了するにはログインが必要です。')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Googleでログインして確認する' })).toBeVisible();
    await captureScreenshot(page, testInfo, 'invite-accept-login-prompt', '招待受諾画面（未ログイン状態）');
  });
});

// ログイン後の確認画面（issue #727）。招待の確認・受諾APIはモックする。
test.describe('Invite Accept Confirmation', () => {
  // Service Workerを経由した通信はpage.routeで模擬できないため止める
  test.use({ serviceWorkers: 'block' });

  test('should accept an invitation only after confirming the inviter', async ({ page }, testInfo) => {
    await loginAsE2EUser(page);

    const acceptedBodies = [];
    await page.route('**/invitations/some-invitation-token', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          inviterDisplayName: '家族A',
          inviterPhotoURL: null,
          isOwnInvitation: false,
          expiresAt: Math.floor(Date.now() / 1000) + 60 * 60,
        }),
      });
    });
    await page.route('**/invitations/accept', async (route) => {
      acceptedBodies.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Family registration successful' }),
      });
    });
    // 受諾・キャンセル後に開くホームの取得
    await page.route(/\/(items|families)(\?.*)?$/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });

    const inviteMessage = page.getByText('家族Aさんから家族共有の招待が届いています');

    // 「キャンセル」は何も送らずホームへ戻る
    await page.goto('./invite/some-invitation-token');
    await expect(inviteMessage).toBeVisible();
    await page.getByRole('button', { name: 'キャンセル' }).click();
    await expect(page).toHaveURL(/\/e2e-user$/);
    expect(acceptedBodies).toHaveLength(0);

    // 開き直して確認画面が出ただけでは受諾せず、「承認する」で受諾する
    await page.goto('./invite/some-invitation-token');
    await expect(inviteMessage).toBeVisible();
    await expect(page.getByText('承認すると、お互いの在庫を見たり更新したりできるようになります')).toBeVisible();
    expect(acceptedBodies).toHaveLength(0);
    await captureScreenshot(page, testInfo, 'invite-accept-confirm', '招待受諾の確認画面');

    await page.getByRole('button', { name: '承認する' }).click();
    await expect(page).toHaveURL(/\/e2e-user$/);
    expect(acceptedBodies).toEqual([{ invitationToken: 'some-invitation-token' }]);
  });
});
