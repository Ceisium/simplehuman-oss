// Captures site screenshots from the app's demo workspace (no real mail).
// Start the app first with `npm run dev`, then run: node site/scripts/capture.mjs
import { chromium } from '@playwright/test';

const base = process.env.APP_URL || 'http://127.0.0.1:3000';
const out = new URL('../public/screens/', import.meta.url).pathname;
const browser = await chromium.launch();

async function shot(name, { dark = false, width = 1440, height = 900 } = {}, act = async () => {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.goto(`${base}/preview`);
  await page.getByRole('list', { name: 'Conversations' }).waitFor();
  if (dark) {
    await page.getByRole('button', { name: 'Settings' }).last().click();
    await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
    await page.keyboard.press('Escape');
    await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur());
    await page.mouse.move(700, 850);
    await page.waitForTimeout(300);
  }
  await page.evaluate(() => document.fonts.ready);
  await act(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}${name}.png` });
  await context.close();
  console.log('saved', name);
}

const open = (page) => page.getByRole('button', { name: /Maya Patel Q4 planning/ }).first().click();
const scenes = {
  inbox: async () => {},
  reader: async (page) => { await open(page); await page.getByRole('heading', { name: 'Q4 planning — a few decisions' }).waitFor(); },
  compose: async (page) => { await page.keyboard.press('c'); await page.getByRole('textbox', { name: 'To' }).first().waitFor(); },
  commands: async (page) => { await page.getByRole('button', { name: /Commands/ }).click(); await page.getByRole('dialog').waitFor(); },
  calendar: async (page) => { await page.keyboard.press('0'); await page.keyboard.press('0'); await page.waitForTimeout(600); },
};
for (const [name, act] of Object.entries(scenes)) {
  await shot(name, {}, act);
  await shot(`${name}-dark`, { dark: true }, act);
}
await shot('mobile', { width: 390, height: 844 });
await browser.close();

// Convert to WebP for the site (needs Python with Pillow):
//   python3 -c "import glob,os;from PIL import Image;[ (Image.open(p).convert('RGB').save(p[:-4]+'.webp','WEBP',quality=82,method=6), os.remove(p)) for p in glob.glob('site/public/screens/*.png')]"
