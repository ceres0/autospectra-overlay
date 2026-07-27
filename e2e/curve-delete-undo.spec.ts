import { test, expect } from '@playwright/test';
import { SAMPLE_FIXTURE } from './helpers';

/**
 * Pins the Toast-undo deletion contract (improve-data-panel-ux):
 * deleting a curve is immediate (no confirm dialog) and the Toast's
 * 撤销 action restores it completely. Also pins the Radix context menu
 * path (right-click → menu item).
 */
test('curve delete via context menu is undoable through the toast', async ({ page }) => {
  // Auto-accept any stray dialog — with the new UX none should appear.
  let dialogSeen = false;
  page.on('dialog', (d) => {
    dialogSeen = true;
    void d.accept();
  });

  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(SAMPLE_FIXTURE);

  const row = page.getByRole('treeitem', { name: /sample/ }).first();
  await expect(row).toBeVisible();

  // Right-click the curve row → Radix context menu
  await row.click({ button: 'right' });
  const deleteItem = page.getByRole('menuitem', { name: '删除曲线' });
  await expect(deleteItem).toBeVisible();
  await deleteItem.click();

  // No confirm dialog; toast with 撤销 appears
  expect(dialogSeen).toBe(false);
  await expect(page.getByText('已删除曲线')).toBeVisible();
  await expect(row).not.toBeVisible();

  // Undo restores the curve (scope to the toast — the toolbar also has 撤销)
  const toast = page.locator('div.fixed.bottom-6');
  await toast.getByRole('button', { name: '撤销' }).click();
  await expect(row).toBeVisible();
});
