import fs from 'fs';
import { test, expect } from './coverageFixture.js';
import { captureScreenshot } from './screenshot.js';

// 家族切替はログイン中のみ表示される。実際のGoogleログインはできないため、
// Firebase Authが永続化するユーザー情報を事前に置き、認証APIを模擬する（issue #719）。
// 保存先のキー名に必要なapiKeyは、二重管理を避けるためアプリの設定から読む
const FIREBASE_API_KEY = fs
  .readFileSync(new URL('../src/firebaseConfig.ts', import.meta.url), 'utf-8')
  .match(/apiKey: "([^"]+)"/)[1];
const OWNER_ID = 'e2e-owner';
const FAMILY_ID = 'e2e-family';
const ITEMS_URL = /\/items(\?.*)?$/;

const item = (itemId, name) => ({
  itemId,
  name,
  currentStock: 5,
  unit: '個',
  updatedAt: '2026-01-01T00:00:00Z',
});

test.describe('Family Switch', () => {
  // Service Workerを経由した通信はpage.routeで模擬できないため止める
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(({ apiKey, uid }) => {
      window.localStorage.setItem(`firebase:authUser:${apiKey}:[DEFAULT]`, JSON.stringify({
        uid,
        email: 'owner@example.com',
        emailVerified: true,
        isAnonymous: false,
        providerData: [],
        stsTokenManager: {
          refreshToken: 'e2e-refresh-token',
          accessToken: 'e2e-access-token',
          expirationTime: Date.now() + 60 * 60 * 1000,
        },
        apiKey,
        appName: '[DEFAULT]',
      }));
    }, { apiKey: FIREBASE_API_KEY, uid: OWNER_ID });

    await page.route('https://identitytoolkit.googleapis.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          users: [{ localId: OWNER_ID, email: 'owner@example.com', emailVerified: true }],
        }),
      });
    });

    await page.route('**/families', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ userId: FAMILY_ID, displayName: '家族A' }]),
      });
    });
  });

  test('should switch between own stock and family stock', async ({ page }, testInfo) => {
    const requestedUserIds = [];
    await page.route(ITEMS_URL, async (route) => {
      const userId = new URL(route.request().url()).searchParams.get('userId');
      requestedUserIds.push(userId);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          userId === FAMILY_ID
            ? [item('family-item', '家族の洗剤')]
            : [item('own-item', '自分のトイレットペーパー')]
        ),
      });
    });

    await page.goto(`./${OWNER_ID}`);

    const ownButton = page.getByRole('button', { name: '自分の在庫' });
    const familyButton = page.getByRole('button', { name: '家族A の在庫' });
    await expect(page.getByText('自分のトイレットペーパー')).toBeVisible();
    await expect(ownButton).toHaveAttribute('aria-pressed', 'true');

    await familyButton.click();
    await expect(page.getByText('家族の洗剤')).toBeVisible();
    await expect(page.getByText('自分のトイレットペーパー')).toBeHidden();
    await expect(familyButton).toHaveAttribute('aria-pressed', 'true');
    expect(requestedUserIds.at(-1)).toBe(FAMILY_ID);
    await captureScreenshot(page, testInfo, 'home-family-stock', '家族の在庫へ切り替えた画面');

    await ownButton.click();
    await expect(page.getByText('自分のトイレットペーパー')).toBeVisible();
    await expect(page.getByText('家族の洗剤')).toBeHidden();
    expect(requestedUserIds.at(-1)).toBe(OWNER_ID);
  });
});
