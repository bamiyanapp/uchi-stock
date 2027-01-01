import { test, expect } from './coverageFixture.js';
import { captureScreenshot } from './screenshot.js';

// StockListは`/items?userId=...`の形でも取得・登録する。glob（`**/items`）はクエリ付きURLに
// 一致せず、モックをすり抜けて本番APIへ実通信してしまう（issue #779）
const ITEMS_URL = /\/items(\?.*)?$/;

test.describe('Home Page', () => {
  test.beforeEach(async ({ page }) => {
    // Mock API calls
    await page.route(ITEMS_URL, async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            itemId: 'item-1',
            name: 'トイレットペーパー',
            currentStock: 5,
            unit: 'ロール',
            updatedAt: '2026-01-01T00:00:00Z',
            // estimateは一覧応答に同梱される（issue #725）
            estimate: {
              estimatedDepletionDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
            },
          },
        ]),
      });
    });

    await page.goto('./');
    // 確実に要素が表示されるのを待つ
    const demoButton = page.getByRole('button', { name: 'デモモード' });
    await demoButton.waitFor({ state: 'visible', timeout: 10000 });
    await demoButton.click();
  });

  test('should display item list', async ({ page }, testInfo) => {
    await expect(page.getByText('うちストック')).toBeVisible();

    const itemCard = page.locator('.card').filter({ hasText: 'トイレットペーパー' });
    await expect(itemCard).toBeVisible();
    await expect(itemCard.getByText('5', { exact: true })).toBeVisible();
    await expect(itemCard.getByText('ロール', { exact: true })).toBeVisible();

    // Use regex to be flexible with the exact number of days
    await expect(page.getByText(/あと約 \d+ 日/)).toBeVisible();
    await captureScreenshot(page, testInfo, 'home-item-list', '品目一覧画面');
  });

  test('should add a new item', async ({ page }, testInfo) => {
    // Mock POST /items
    await page.route(ITEMS_URL, async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            itemId: 'new-item-id',
            name: body.name,
            unit: body.unit,
            currentStock: 0,
            createdAt: new Date().toISOString(),
          }),
        });
      } else {
        // GET /items - show the new item
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              itemId: 'item-1',
              name: 'トイレットペーパー',
              currentStock: 5,
              unit: 'ロール',
              updatedAt: '2026-01-01T00:00:00Z',
            },
            {
              itemId: 'new-item-id',
              name: 'ティッシュ',
              currentStock: 0,
              unit: '箱',
              updatedAt: new Date().toISOString(),
            },
          ]),
        });
      }
    });

    await page.click('button:has-text("新しい品目を追加")');
    await page.fill('#itemName', 'ティッシュ');
    await page.fill('#itemUnit', '箱');
    
    // Intercept the fetch call after clicking submit to verify it was called
    const submitButton = page.getByRole('button', { name: '登録する' });
    await submitButton.click();

    // Verify the new item is displayed
    const newItemCard = page.locator('.card').filter({ hasText: 'ティッシュ' }).first();
    await expect(newItemCard).toBeVisible();
    await expect(newItemCard.getByText('0', { exact: true })).toBeVisible();
    await expect(newItemCard.getByText('箱', { exact: true })).toBeVisible();
    await captureScreenshot(page, testInfo, 'home-add-item', '品目追加後の一覧画面');
  });

  test.skip('should display past history date when it is not a prediction', async ({ page }) => {
    const pastDateTime = '2026-01-10T12:00:00Z';
    
    // Mock items with a past updatedAt
    await page.route(ITEMS_URL, async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            itemId: 'item-old',
            name: '古新聞',
            currentStock: 10,
            unit: '束',
            updatedAt: pastDateTime,
            estimate: { predictedStock: 10, currentStock: 10, stockPercentage: 100 },
          },
        ]),
      });
    });


    await page.goto('./');
    
    // Check if the past date is displayed
    // The format of toLocaleDateString() can vary by environment, 
    // but sv-SE in handleDateChange suggests ISO-like or similar format.
    // In many environments it will be YYYY/M/D or similar.
    // Use regex to be flexible with the date format (e.g. 2026/1/10 or 1/10/2026)
    await expect(page.getByText(/2026.*1.*10.*時点の情報|1.*10.*2026.*時点の情報/)).toBeVisible();
  });
});

// 取得失敗は空状態と区別して表示する（issue #724）
test.describe('Home Page - 取得失敗', () => {
  test('should show a load error and recover by reloading', async ({ page }, testInfo) => {
    let failing = true;
    await page.route(ITEMS_URL, async route => {
      await route.fulfill(
        failing
          ? {
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({ message: 'Internal Server Error' }),
            }
          : { status: 200, contentType: 'application/json', body: JSON.stringify([]) }
      );
    });

    await page.goto('./');
    await page.getByRole('button', { name: 'デモモード' }).click();

    await expect(page.getByRole('alert')).toContainText('サーバーでエラーが発生しました。');
    await expect(page.getByText('Internal Server Error')).toHaveCount(0);
    await expect(page.getByText('まだ品目がありません。')).toHaveCount(0);
    await captureScreenshot(page, testInfo, 'home-load-error', '品目一覧の取得に失敗した画面');

    failing = false;
    await page.getByRole('button', { name: '再読み込み' }).click();
    await expect(page.getByText('まだ品目がありません。')).toBeVisible();
  });
});
