import { test, expect } from './coverageFixture.js';
import { captureScreenshot } from './screenshot.js';

test.describe('Top Page and Demo Mode', () => {
  test.beforeEach(async ({ page }) => {
    // 常にトップページから開始
    await page.goto('./');
  });

  test('should stay on top page and can navigate back from other pages', async ({ page }, testInfo) => {
    // 1. トップページに留まることを確認
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText('利用開始')).toBeVisible();
    await captureScreenshot(page, testInfo, 'top-page', 'トップページ');

    // 2. ユーザーガイド画面へ遷移
    await page.click('button:has-text("使い方")');
    await expect(page).toHaveURL(/\/guide/);
    await captureScreenshot(page, testInfo, 'top-guide', 'ユーザーガイド画面');

    // 3. ユーザーガイド独自の「戻る」ボタンをクリックしてトップに戻る
    // (UserGuideには共通Headerが含まれていないため)
    const backButton = page.locator('a:has-text("戻る")');
    await backButton.waitFor({ state: 'visible' });
    await backButton.click();

    // 戻り先は紹介ページ表示を止めるための /?lp=1（issue #733）
    await expect(page).toHaveURL(/\/\?lp=1$/);
    await expect(page.getByText('利用開始')).toBeVisible();
  });

  test('should display demo mode data and can navigate back', async ({ page }, testInfo) => {
    // デモモードは実際のバックエンド（test-userの共有データ）を参照するため、
    // 他PRのCIが並行して同じデータを操作すると本テストが不安定化する
    // （issue #307）。他specと同様にAPIレスポンスをモックして独立させる。
    // StockList.jsxはuserId確定後に`?userId=test-user`付きで再フェッチする
    // ため、末尾に`*`を付けクエリ文字列の有無どちらにもマッチさせる
    await page.route('**/items*', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            itemId: 'demo-item-1',
            name: 'トイレットペーパー',
            currentStock: 5,
            unit: 'ロール',
            updatedAt: '2026-01-01T00:00:00Z',
            estimate: { estimatedDepletionDate: null },
          },
        ]),
      });
    });


    // 1. デモモードへ遷移
    const demoButton = page.getByRole('button', { name: 'デモモード' });
    await demoButton.waitFor({ state: 'visible' });
    await demoButton.click();
    
    await expect(page).toHaveURL(/\/demo/);
    
    // 2. デモデータが表示されていることを確認
    // 複数の「トイレットペーパー」が存在する可能性があるため first() を使用
    const demoItem = page.getByText('トイレットペーパー').first();
    await demoItem.waitFor({ state: 'visible', timeout: 10000 });
    await expect(demoItem).toBeVisible();

    // デモ画面は閲覧専用で、書き込み操作の代わりにログインを案内する（issue #730）
    await expect(page.getByText('ログインすると、自分の在庫を登録・更新できます')).toBeVisible();
    await expect(page.getByRole('button', { name: 'ログイン', exact: true }).last()).toBeVisible();
    await expect(page.getByRole('button', { name: '新しい品目を追加' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'トイレットペーパーを削除' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '在庫を更新する' })).toHaveCount(0);
    await captureScreenshot(page, testInfo, 'top-demo-mode', 'デモモード画面');

    // 3. ヘッダーのロゴをクリックしてトップに戻る
    const logoLink = page.locator('header a:has-text("うちストック")');
    await logoLink.waitFor({ state: 'visible' });
    await logoLink.click();

    // ロゴの戻り先は紹介ページ表示を止めるための /?lp=1（issue #733）
    await expect(page).toHaveURL(/\/\?lp=1$/);
    await expect(page.getByText('利用開始')).toBeVisible();
  });
});
