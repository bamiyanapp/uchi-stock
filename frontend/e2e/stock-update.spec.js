import { test, expect } from './coverageFixture.js';
import { captureScreenshot } from './screenshot.js';

test.describe('Stock Update Page', () => {
  test.beforeEach(async ({ page }) => {
    // Mock API calls
    await page.route('**/items/item-1', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          itemId: 'item-1',
          name: 'トイレットペーパー',
          currentStock: 5,
          unit: 'ロール',
          updatedAt: '2026-01-01T00:00:00Z',
        }),
      });
    });

    await page.route('**/items/item-1/consume', async route => {
      await route.fulfill({ status: 200 });
    });

    await page.route('**/items/item-1/stock', async route => {
      await route.fulfill({ status: 200 });
    });

    // Use relative path to work with baseURL including /uchi-stock/
    await page.goto('item/item-1/update');
  });

  test('should allow entering consumption and purchase', async ({ page }, testInfo) => {
    await expect(page.getByText('在庫を更新する')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('トイレットペーパー')).toBeVisible();

    // Enter consumption
    // 在庫数の直接修正欄（#direct-stock-input）もnumber入力のため、
    // first/lastではなくidで消費・購入欄を指定する（issue #729）
    const consumptionInput = page.locator('#consumption-input');
    await consumptionInput.fill('2');

    // Enter purchase
    const purchaseInput = page.locator('#purchase-input');
    await purchaseInput.fill('12');

    // Enter memo
    await page.getByPlaceholder('例: 特売で購入').fill('テストメモ');
    await captureScreenshot(page, testInfo, 'stock-update-form', '在庫更新フォーム入力画面');

    // Mock navigation after submit
    await page.route('**/items/*/history', async route => {
        await route.fulfill({ status: 200, body: JSON.stringify([]) });
    });
    await page.route('**/items/item-1', async route => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            itemId: 'item-1', name: 'トイレットペーパー', currentStock: 15,
            unit: 'ロール', updatedAt: '2026-01-01T00:00:00Z', estimate: null,
          }),
        });
    });

    // Submit
    await page.getByRole('button', { name: '更新を保存する' }).click();

    // Should redirect to detail page
    await expect(page).toHaveURL(/.*item\/item-1$/);
  });

  test('should allow correcting stock directly', async ({ page }, testInfo) => {
    // 保存後の詳細画面で、直接修正の履歴と残量を確認できるようにする（issue #729）
    await page.route('**/items/item-1/history', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { historyId: 'h2', itemId: 'item-1', type: 'update', quantity: -2, newStock: 3, date: '2026-01-02T00:00:00Z', memo: '棚卸し' },
          { historyId: 'h1', itemId: 'item-1', type: 'creation', quantity: 5, date: '2026-01-01T00:00:00Z', memo: '初回登録' },
        ]),
      });
    });
    // 保存（PUT）の後は、修正後の在庫数を返す
    let putBody = null;
    await page.route('**/items/item-1', async route => {
      if (route.request().method() === 'PUT') {
        putBody = route.request().postDataJSON();
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          itemId: 'item-1', name: 'トイレットペーパー', currentStock: putBody ? 3 : 5,
          unit: 'ロール', updatedAt: '2026-01-01T00:00:00Z', estimate: null,
        }),
      });
    });

    await page.getByText('在庫数を直接修正する').click();
    await expect(page.getByText('数え直した結果に合わせます。消費ペースの計算には含まれません。')).toBeVisible();
    await page.getByLabel('実際の在庫数 (ロール)').fill('3');
    const saveButton = page.getByRole('button', { name: '直接修正を保存する' });
    await saveButton.scrollIntoViewIfNeeded();
    await captureScreenshot(page, testInfo, 'stock-direct-correction', '在庫数の直接修正の入力画面');

    await saveButton.click();

    await expect(page).toHaveURL(/.*item\/item-1$/);
    expect(putBody).toEqual({ currentStock: 3 });
    const correctionRow = page.getByRole('row', { name: /棚卸し/ });
    await expect(correctionRow).toContainText('修正');
    await expect(correctionRow).toContainText('3 ロール');
    await correctionRow.scrollIntoViewIfNeeded();
    await captureScreenshot(page, testInfo, 'stock-direct-correction-history', '直接修正後の履歴');
  });
});
