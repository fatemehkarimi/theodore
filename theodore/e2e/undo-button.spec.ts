import { devices, expect, test } from '@playwright/test';
import { PLACEHOLDER } from './constant';
import {
  expectExactText,
  expectNoPageErrors,
  installPageErrorTracking,
} from './utils';

test('undo button undoes typing step by step and is disabled when there is nothing to undo', async ({
  page,
}) => {
  const pageErrors = installPageErrorTracking(page);
  await page.goto('/');

  const undoButton = page.getByTestId('undo');
  const preview = page.getByTestId('plain-text-preview');
  await expect(undoButton).toBeDisabled();

  const editor = page.getByTestId('editor');
  await editor.click();
  await editor.pressSequentially('abc', { delay: 50 });
  await expectExactText(preview, 'abc');
  await expect(undoButton).toBeEnabled();

  await undoButton.click();
  await expectExactText(preview, 'ab');
  await undoButton.click();
  await expectExactText(preview, 'a');
  await undoButton.click();
  await expectExactText(preview, '');

  await expect(undoButton).toBeDisabled();
  await expect(page.getByText(PLACEHOLDER, { exact: true })).toBeVisible();
  expectNoPageErrors(pageErrors);
});

test('undo button undoes formatting', async ({ page }) => {
  const pageErrors = installPageErrorTracking(page);
  await page.goto('/');

  const editor = page.getByTestId('editor');
  await editor.click();
  await editor.pressSequentially('hello', { delay: 50 });
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.getByTestId('format-bold').click();
  await expect(editor.locator('.theodore_bold')).toHaveText('hello');

  await page.getByTestId('undo').click();
  await expect(editor.locator('.theodore_bold')).toHaveCount(0);
  await expectExactText(page.getByTestId('plain-text-preview'), 'hello');
  expectNoPageErrors(pageErrors);
});

test.describe('on mobile', () => {
  // defaultBrowserType cannot be changed inside a describe block
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { defaultBrowserType, ...pixel5 } = devices['Pixel 5'];
  test.use(pixel5);

  test('tapping undo undoes the last edit and keeps the focus in the editor', async ({
    page,
  }) => {
    const pageErrors = installPageErrorTracking(page);
    await page.goto('/');

    const editor = page.getByTestId('editor');
    await editor.tap();
    await page.keyboard.type('hi', { delay: 50 });
    await expectExactText(page.getByTestId('plain-text-preview'), 'hi');

    await page.getByTestId('undo').tap();
    await expectExactText(page.getByTestId('plain-text-preview'), 'h');
    await expect(editor).toBeFocused();

    // typing continues where the caret was left
    await page.keyboard.type('ey', { delay: 50 });
    await expectExactText(page.getByTestId('plain-text-preview'), 'hey');
    expectNoPageErrors(pageErrors);
  });
});
