import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  expectExactText,
  expectNoPageErrors,
  installPageErrorTracking,
  undoShortcut,
} from './utils';

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';

const typeInEditor = async (page: Page, text: string) => {
  const editor = page.getByTestId('editor');
  await editor.click();
  await editor.pressSequentially(text, { delay: 50 });
  return editor;
};

const selectBackward = async (page: Page, count: number) => {
  for (let i = 0; i < count; i++) await page.keyboard.press('Shift+ArrowLeft');
};

test('ctrl+b bolds the selected text and undo removes it', async ({ page }) => {
  const pageErrors = installPageErrorTracking(page);
  await page.goto('/');

  const editor = await typeInEditor(page, 'hello');
  await selectBackward(page, 3);
  await page.keyboard.press(`${modifier}+B`);

  await expect(editor.locator('.theodore_bold')).toHaveText('llo');
  await expectExactText(page.getByTestId('plain-text-preview'), 'hello');
  await expectExactText(page.getByTestId('markdown-preview'), 'he**llo**');

  await page.keyboard.press(undoShortcut());
  await expect(editor.locator('.theodore_bold')).toHaveCount(0);
  await expectExactText(page.getByTestId('markdown-preview'), 'hello');
  expectNoPageErrors(pageErrors);
});

test('ctrl+i italicizes the selected text and keeps the selection', async ({
  page,
}) => {
  const pageErrors = installPageErrorTracking(page);
  await page.goto('/');

  const editor = await typeInEditor(page, 'hello world');
  await selectBackward(page, 5);
  await page.keyboard.press(`${modifier}+I`);
  await expect(editor.locator('.theodore_italic')).toHaveText('world');

  // the selection is kept, so bold applies to the same text
  await page.keyboard.press(`${modifier}+B`);
  await expect(editor.locator('.theodore_bold.theodore_italic')).toHaveText(
    'world',
  );
  await expectExactText(
    page.getByTestId('markdown-preview'),
    'hello ***world***',
  );
  expectNoPageErrors(pageErrors);
});

test('toolbar buttons toggle formats and show the active state', async ({
  page,
}) => {
  const pageErrors = installPageErrorTracking(page);
  await page.goto('/');

  const editor = await typeInEditor(page, 'hello');
  const boldButton = page.getByTestId('format-bold');
  await selectBackward(page, 5);
  await expect(boldButton).toHaveAttribute('aria-pressed', 'false');

  await boldButton.click();
  await expect(editor.locator('.theodore_bold')).toHaveText('hello');
  await expect(boldButton).toHaveAttribute('aria-pressed', 'true');

  await boldButton.click();
  await expect(editor.locator('.theodore_bold')).toHaveCount(0);
  await expect(boldButton).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('format-italic').click();
  await expect(editor.locator('.theodore_italic')).toHaveText('hello');
  expectNoPageErrors(pageErrors);
});

test('ctrl+b with a collapsed caret formats the next typed text', async ({
  page,
}) => {
  const pageErrors = installPageErrorTracking(page);
  await page.goto('/');

  const editor = await typeInEditor(page, 'ab');
  await page.keyboard.press(`${modifier}+B`);
  await page.keyboard.type('cd', { delay: 50 });
  await page.keyboard.press(`${modifier}+B`);
  await page.keyboard.type('e', { delay: 50 });

  await expect(editor.locator('.theodore_bold')).toHaveText('cd');
  await expectExactText(page.getByTestId('plain-text-preview'), 'abcde');
  await expectExactText(page.getByTestId('markdown-preview'), 'ab**cd**e');
  expectNoPageErrors(pageErrors);
});

test('bold across two paragraphs keeps paragraphs and splits text nodes', async ({
  page,
}) => {
  const pageErrors = installPageErrorTracking(page);
  await page.goto('/');

  const editor = await typeInEditor(page, 'hello world');
  await page.keyboard.press('Enter');
  await page.keyboard.type('foo bar', { delay: 50 });

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  // from after "foo" back to before "world": 3 + 1 (paragraph) + 5
  await selectBackward(page, 9);
  await page.keyboard.press(`${modifier}+B`);

  await expect(editor.locator('p')).toHaveCount(2);
  await expect(editor.locator('.theodore_bold')).toHaveText(['world', 'foo']);
  await expectExactText(
    page.getByTestId('markdown-preview'),
    'hello **world**\n**foo** bar',
  );

  // editing inside the bold text keeps it bold
  await page.keyboard.press('ArrowRight');
  // like the other specs, let the selection change settle before deleting
  await delay(50);
  await page.keyboard.press('Backspace');
  await expect(editor.locator('.theodore_bold')).toHaveText(['world', 'fo']);
  expectNoPageErrors(pageErrors);
});
