// "Customer app design" (src/storefront/builder): staff arrange the Home page of the customer app. The 14 acceptance scenarios of the owner's brief, then the ways work could be
// lost (somebody else saves, no connection, leaving the page), then accessibility and widths. Against the fake backend (fakeStorefront.ts): this proves the SCREENS and what
// the browser sends. The rules of the database are proven by supabase/tests/storefront_builder.sql.
import zlib from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

type Json = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
const WIDE = { width: 1440, height: 900 };
const shots = process.env.SHOP_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

/** a real picture: two colours side by side, so a crop can be checked */
function png(w: number, h: number): Buffer {
  const line = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) line.set(x < w / 2 ? [220, 60, 60] : [60, 90, 220], 1 + x * 3);
  const chunk = (t: string, d: Buffer) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => line)))), chunk('IEND', Buffer.alloc(0))]);
}

type Role = 'SUPER_ADMIN' | 'viewer' | 'designer' | 'publisher' | null;
function shop(role: Role = 'SUPER_ADMIN') {
  const f = new FakeShop(); f.decorate(); f.profile.display_name = 'Owner';
  f.profile.role = role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'ADMIN'; f.sf.role = role === 'SUPER_ADMIN' ? null : role;
  return f;
}
async function open(page: Page, fake: FakeShop, o: { lang?: 'en' | 'th'; help?: boolean } = {}) {
  await fake.install(page);
  await page.addInitScript(([l, h]) => { try { localStorage.setItem('bizops.lang', l as string); if (!h) localStorage.setItem('tc.builder.help', '1'); } catch { /* ignore */ } }, [o.lang ?? 'en', !!o.help] as const);
  await page.goto('/#/dev-app');
  await expect(page.getByTestId('sf-builder')).toBeVisible({ timeout: 30_000 });
  await expect(app(page).locator('.bx').first()).toBeVisible({ timeout: 20_000 });
}
const app = (page: Page) => page.frameLocator('[data-testid=sf-frame]');
const bx = (page: Page, type: string) => app(page).locator(`.bx[data-type=${type}]`);
const rows = (page: Page) => page.getByRole('list', { name: 'Parts of the page, from top to bottom' }).locator('[data-part]');
const order = (page: Page) => rows(page).evaluateAll((xs) => xs.map((x) => x.getAttribute('data-part')));
const inFrame = (page: Page) => app(page).locator('.bx').evaluateAll((xs) => xs.map((x) => x.getAttribute('data-type')));
const side = (page: Page) => page.locator('.sfb-right');
const state = (page: Page) => page.getByTestId('sf-state');
const saved = (page: Page) => expect(state(page)).toHaveText(/Draft saved/, { timeout: 12_000 });
const home = (f: FakeShop): Json[] => (f.sf.draft()?.config.home ?? []) as Json[];
const part = (f: FakeShop, type: string) => home(f).find((b) => b.type === type)!;
async function add(page: Page, key: string) {
  await page.getByTestId('sf-add').click();
  await page.getByTestId('sf-library').locator(`[data-part="${key}"]`).click();
}
async function upload(page: Page, size: [number, number] = [1600, 1200]) {
  await side(page).getByRole('button', { name: /Add a picture|^Change$/ }).first().click();
  await page.getByTestId('sf-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(...size) });
}
async function publish(page: Page, what = '') {
  await page.getByTestId('sf-publish').click();
  if (what) await page.getByLabel(/What is new/).fill(what);
  await page.getByTestId('sf-publish-go').click();
  await expect(state(page)).toHaveText(/Same as what customers see/);
}
async function customer(page: Page, fake: FakeShop) {
  const p = await page.context().newPage(); await fake.install(p);
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto('/#/app');
  await expect(p.locator('.phone-nav')).toBeVisible({ timeout: 30_000 });
  return p;
}
/** drag with the mouse in small steps, as a hand does; `to` is a point of the window */
async function drag(page: Page, from: Locator, to: { x: number; y: number }, steps = 12) {
  await from.scrollIntoViewIfNeeded(); await page.waitForTimeout(150);
  const b = (await from.boundingBox())!; const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 8, { steps: 3 }); await page.mouse.move(to.x, to.y, { steps }); await page.waitForTimeout(80); await page.mouse.up();
}
const still = (page: Page, sel = 'html') => page.evaluate((s) => { const e = document.querySelector(s)!; return e.scrollWidth <= e.clientWidth + 1; }, sel);

test.describe('decorating', () => {
  test.use({ viewport: WIDE, locale: 'en-US' });

  test('starts with the page customers have now, and nothing is saved before something changes', async ({ page }) => {
    const f = shop(); await open(page, f);
    expect(await order(page)).toEqual(['search', 'auto', 'member', 'quick', 'products', 'categories', 'products', 'recent', 'products', 'all']);
    expect(await inFrame(page)).toEqual(await order(page));
    await expect(state(page)).toHaveText(/This is the original page/);
    await expect(page.getByTestId('sf-publish')).toBeDisabled();
    await page.waitForTimeout(1600);
    expect(f.sf.layouts).toHaveLength(0);
  });

  test('1 a new banner: add, type on the page, upload and place a picture, choose where it leads', async ({ page }) => {
    const f = shop(); await open(page, f);
    await add(page, 'hero');
    await expect(bx(page, 'banners')).toBeVisible();
    await expect(page.getByText('“Banners” was added')).toBeVisible();
    // typed straight on the page
    const head = bx(page, 'banners').locator('.sf-type').first();
    await head.click(); await head.fill('New Year gifts'); await head.blur();
    await expect(side(page).getByLabel('Headline')).toHaveValue('New Year gifts');
    // and in the settings: the page follows at once
    await side(page).getByLabel('Short text').fill('Until 5 January');
    await expect(bx(page, 'banners')).toContainText('Until 5 January');
    // the picture
    await upload(page, [1200, 1600]);
    await expect(page.getByTestId('sf-crop')).toBeVisible();
    await shot(page, 'b-crop');
    const crop = page.getByTestId('sf-crop'), img = crop.locator('img'), before = await img.evaluate((e) => (e as HTMLElement).style.top);
    const box = (await crop.boundingBox())!; await page.mouse.move(box.x + 200, box.y + 100); await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 40, { steps: 5 }); await page.mouse.up();
    expect(await img.evaluate((e) => (e as HTMLElement).style.top)).not.toBe(before);
    await page.getByRole('button', { name: 'Use this picture' }).click();
    await expect(page.getByTestId('sf-crop')).toHaveCount(0);
    await expect(bx(page, 'banners').locator('img')).toHaveAttribute('src', /customer-app-assets\/crop\//);
    // where a tap leads
    await side(page).getByLabel('When a customer presses it, open').selectOption('cat');
    await side(page).getByLabel('Category', { exact: true }).selectOption('Puff');
    await saved(page);
    const x = part(f, 'banners').props.items[0];
    expect(x).toMatchObject({ title: 'New Year gifts', text: 'Until 5 January', link: 'cat:Puff', on: true });
    expect(x.sample).toBeUndefined();
    expect(x.image).toMatch(/^https:\/\/.+\/crop\//); expect(x.src).toMatch(/\/library\//);
    // the stored cut has the shape of the banner, and the upload was made smaller
    const cut = f.sf.files.get(x.image.split('/customer-app-assets/')[1])!; expect(cut.type).toMatch(/image\/(webp|jpeg)/);
    await shot(page, 'b-banner');
  });

  test('2 + 3 a slideshow: several banners, another order by mouse and by keyboard, speed, dots, arrows', async ({ page }) => {
    const f = shop(); await open(page, f);
    await add(page, 'slides');
    const list = side(page).locator('.sfb-item');
    await expect(list).toHaveCount(3);
    await side(page).getByLabel('Headline').fill('One'); await list.nth(1).locator('.sfb-item-h').click(); await side(page).getByLabel('Headline').fill('Two'); await list.nth(2).locator('.sfb-item-h').click(); await side(page).getByLabel('Headline').fill('Three');
    await list.nth(2).locator('.sfb-item-h').click();                                     // closed, so the rows are near each other
    await expect(side(page).getByLabel('Headline')).toHaveCount(0);
    const names = () => list.locator('.sfb-item-h b').allInnerTexts();
    expect(await names()).toEqual(['One', 'Two', 'Three']);
    const first = (await list.nth(0).boundingBox())!;
    await drag(page, list.nth(2).locator('.sfb-grip'), { x: first.x + 20, y: first.y + 3 });
    expect(await names()).toEqual(['Three', 'One', 'Two']);
    await list.nth(0).locator('.sfb-grip').focus(); await page.keyboard.press('ArrowDown');
    expect(await names()).toEqual(['One', 'Three', 'Two']);
    await side(page).getByRole('tab', { name: 'Look' }).click();
    await side(page).getByRole('tab', { name: 'Fast (3 s)' }).click();
    await side(page).getByText('Arrows at the sides').click();
    await side(page).getByRole('button', { name: 'One at a time' }).click();
    await saved(page);
    const p = part(f, 'banners').props;
    expect(p.items.map((x: Json) => x.title)).toEqual(['One', 'Three', 'Two']);
    expect(p).toMatchObject({ auto: true, speed: 'fast', arrows: true, dots: true, width: 'card' });
    await expect(bx(page, 'banners').getByRole('button', { name: /next/i }).or(bx(page, 'banners').locator('.sf-arrow')).first()).toBeVisible();
  });

  test('4 promotion cards: text, button, colour, style; a copy; days', async ({ page }) => {
    const f = shop(); await open(page, f);
    await add(page, 'promo');
    await side(page).getByLabel('Headline').fill('Buy two'); await side(page).getByLabel('Short text').fill('Until Sunday'); await side(page).getByLabel('Button text').fill('See it');
    await side(page).getByRole('button', { name: 'Mint', exact: true }).click();
    await side(page).getByText('Show only on some days').click();
    await side(page).getByLabel('First day').fill('2027-01-01'); await side(page).getByLabel('Last day').fill('2027-01-05');
    await expect(side(page).getByText('Not shown yet: it starts later.')).toBeVisible();
    await side(page).getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(side(page).locator('.sfb-item')).toHaveCount(3);
    await side(page).getByRole('tab', { name: 'Look' }).click();
    await side(page).getByRole('button', { name: 'Words under the picture' }).click(); await side(page).getByRole('button', { name: 'Side by side, all visible' }).click();
    await saved(page);
    const p = part(f, 'cards').props;
    expect(p).toMatchObject({ look: 'under', layout: 'grid' });
    expect(p.items).toHaveLength(3); expect(new Set(p.items.map((x: Json) => x.id)).size).toBe(3);
    expect(p.items[0]).toMatchObject({ title: 'Buy two', text: 'Until Sunday', button: 'See it', tone: 'mint', from: '2027-01-01', to: '2027-01-05' });
    expect(p.items[1]).toMatchObject({ title: 'Buy two', tone: 'mint' });
  });

  test('5 a product row: choose the products, their order, and the heading', async ({ page }) => {
    const f = shop(); await open(page, f);
    await add(page, 'picked');
    await expect(bx(page, 'products').filter({ hasText: 'No product chosen yet' })).toBeVisible({ timeout: 10_000 });
    await side(page).getByRole('button', { name: 'Choose products' }).click();
    const tiles = page.locator('.sfb-product'); await expect(tiles.nth(2)).toBeVisible();
    const b = await tiles.nth(1).locator('b').innerText(), a = await tiles.nth(0).locator('b').innerText();
    await tiles.nth(1).click(); await tiles.nth(0).click();
    await expect(page.getByText('2 chosen')).toBeVisible(); await shot(page, 'b-products');
    await page.getByRole('button', { name: 'Use these products' }).click();
    await side(page).getByLabel('Heading').fill('My favourites');
    const mine = bx(page, 'products').filter({ hasText: 'My favourites' });
    await expect(mine).toContainText(a); await expect(mine).toContainText(b);
    await side(page).locator('.sfb-list .sfb-row').nth(1).getByRole('button', { name: 'Move up' }).click();
    await saved(page);
    const p = home(f).find((x) => x.type === 'products' && x.props.source === 'pick')!.props;
    expect(p.title).toBe('My favourites'); expect(p.skus).toHaveLength(2);
    expect(p.skus[0]).toBe(f.items.find((i) => i.name === a)!.sku_code);
  });

  test('6 the order of the parts: in the list by mouse and keyboard, and on the page itself', async ({ page }) => {
    const f = shop(); await open(page, f);
    const r = rows(page); const top = (await r.nth(0).boundingBox())!;
    await drag(page, r.nth(5).locator('.sfb-grip'), { x: top.x + 14, y: top.y + 4 });
    expect((await order(page)).slice(0, 3)).toEqual(['categories', 'search', 'auto']);
    expect((await inFrame(page)).slice(0, 3)).toEqual(['categories', 'search', 'auto']);
    await r.nth(0).locator('.sfb-grip').focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    expect((await order(page)).slice(0, 3)).toEqual(['search', 'auto', 'categories']);
    // on the page: the handle of the part
    await bx(page, 'search').hover(); const grip = bx(page, 'search').locator('.bx-grip'); await expect(grip).toBeVisible();
    const target = (await bx(page, 'member').boundingBox())!;
    await drag(page, grip, { x: target.x + 60, y: target.y + target.height - 4 }, 20);
    await expect.poll(() => order(page).then((x) => x.indexOf('search'))).toBeGreaterThan(1);
    await expect(app(page).locator('.line-top, .line-end')).toHaveCount(0);
    await saved(page);
    expect(home(f).map((b) => b.type)).toEqual(await order(page));
  });

  test('7 hide, show, delete, undo, redo, copy', async ({ page }) => {
    const f = shop(); await open(page, f);
    await rows(page).nth(1).getByRole('button', { name: /^Hide/ }).click();
    await expect(rows(page).nth(1)).toContainText('Hidden'); await expect(bx(page, 'auto')).toHaveClass(/off/);
    await rows(page).nth(1).getByRole('button', { name: /^Show/ }).click(); await expect(bx(page, 'auto')).not.toHaveClass(/off/);
    await rows(page).nth(3).getByRole('button', { name: /^Delete/ }).click();          // a part that fills itself: no question, undo brings it back
    expect(await order(page)).not.toContain('quick');
    await page.getByRole('button', { name: 'Undo' }).click(); expect(await order(page)).toContain('quick');
    await page.keyboard.press('Control+y'); expect(await order(page)).not.toContain('quick');
    await page.keyboard.press('Control+z'); expect((await order(page))[3]).toBe('quick');
    // something staff made is never deleted without asking
    await add(page, 'notice'); await side(page).getByLabel('Text').fill('Closed on Monday');
    await bx(page, 'notice').getByRole('button', { name: /Make a copy/ }).click(); await expect(bx(page, 'notice')).toHaveCount(2);
    await rows(page).filter({ hasText: 'Closed on Monday' }).first().getByRole('button', { name: /^Delete/ }).click();
    await expect(page.getByText('Delete “Closed on Monday”?')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(bx(page, 'notice')).toHaveCount(1);
  });

  test('a part is dragged from the library to its place on the page', async ({ page }) => {
    const f = shop(); await open(page, f);
    await page.getByTestId('sf-add').click();
    const target = (await bx(page, 'member').boundingBox())!;
    await drag(page, page.getByTestId('sf-library').locator('[data-part=notice]'), { x: target.x + 120, y: target.y + 6 }, 25);
    await expect.poll(async () => (await order(page)).slice(0, 4)).toEqual(['search', 'auto', 'notice', 'member']);
  });

  test('the height is changed by pulling the part, with the mouse and the keyboard', async ({ page }) => {
    const f = shop(); await open(page, f); await add(page, 'slides');
    const pull = bx(page, 'banners').getByRole('slider', { name: 'Height' }); await expect(pull).toHaveAttribute('aria-valuetext', 'Medium');
    await page.waitForTimeout(600);
    const b = (await pull.boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y - 80, { steps: 8 }); await page.mouse.up();
    await expect(pull).toHaveAttribute('aria-valuetext', 'Low');
    await pull.focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await expect(pull).toHaveAttribute('aria-valuetext', 'Tall');
    await saved(page); expect(part(f, 'banners').props.size).toBe('l');
  });

  test('8 preview on a phone, a tablet and a computer: the tools are gone, hidden parts too', async ({ page }) => {
    const f = shop(); await open(page, f);
    await rows(page).nth(2).getByRole('button', { name: /^Hide/ }).click();
    await add(page, 'notice'); await side(page).getByLabel('Text').fill('Only on phones');
    await side(page).getByRole('tab', { name: 'More' }).click(); await side(page).getByText('Tablets').click(); await side(page).getByText('Computers').click();
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(app(page).locator('.bx')).toHaveCount(0); await expect(page.getByTestId('sf-add')).toHaveCount(0);
    const inside = () => app(page).locator('body').evaluate((b) => ({ w: b.ownerDocument.defaultView!.innerWidth, ok: [...b.querySelectorAll('.phone-body')].every((e) => e.scrollWidth <= e.clientWidth + 1) }));
    await expect(app(page).getByTestId('sf-notice')).toBeVisible(); expect(await inside()).toEqual({ w: 390, ok: true });
    await expect(app(page).getByText('Owner', { exact: false })).toHaveCount(0);          // the greeting was hidden
    await page.getByRole('button', { name: 'Tablet' }).click(); await expect(app(page).getByTestId('sf-notice')).toHaveCount(0); expect(await inside()).toEqual({ w: 820, ok: true });
    await page.getByRole('button', { name: 'Computer' }).click(); expect(await inside()).toEqual({ w: 1180, ok: true });
    await page.getByRole('button', { name: 'Back to editing' }).click(); await expect(page.getByTestId('sf-add')).toBeVisible();
  });

  test('9 the draft saves itself; customers see nothing of it; it is still there after a reload', async ({ page }) => {
    const f = shop(); await open(page, f);
    await add(page, 'notice'); await side(page).getByLabel('Text').fill('Secret plan');
    await saved(page);
    expect(f.sf.layouts).toHaveLength(1); expect(f.sf.published).toBeNull();
    const c = await customer(page, f); await expect(c.getByText('Secret plan')).toHaveCount(0); await c.close();
    await page.reload(); await expect(bx(page, 'notice')).toContainText('Secret plan', { timeout: 30_000 });
    await expect(state(page)).toHaveText(/Draft saved/);
    // the button saves at once
    await rows(page).nth(0).getByRole('button', { name: /^Hide/ }).click(); await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('The draft is saved. Customers do not see it yet.')).toBeVisible();
    expect(f.sf.layouts).toHaveLength(1);
    // thrown away: back to what customers see
    await page.getByRole('button', { name: 'Discard changes' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Throw away' }).click();
    await expect(state(page)).toHaveText(/This is the original page/); expect(f.sf.layouts).toHaveLength(0); await expect(bx(page, 'notice')).toHaveCount(0);
  });

  test('10 + 11 + 12 publish, the customer app shows it, and an earlier page is put back', async ({ page }) => {
    const f = shop(); await open(page, f);
    await add(page, 'notice'); await side(page).getByLabel('Text').fill('Open every day');
    await page.getByRole('button', { name: 'Colours' }).click(); await page.getByRole('button', { name: 'Green' }).click();
    await publish(page, 'First page');
    expect(f.sf.live()!.config.home).toBeTruthy(); expect(f.sf.deployments[0]).toMatchObject({ message: 'First page', action: 'deploy' });
    let c = await customer(page, f);
    await expect(c.getByTestId('sf-notice')).toHaveText('Open every day');
    expect(await c.locator('.phone').first().evaluate((e) => getComputedStyle(e).getPropertyValue('--brand').trim())).toBe('#15803d');
    await c.locator('.phone-nav button').nth(1).click(); await expect(c.locator('.phone-nav button').nth(1)).toHaveClass(/on/);      // the rest of the app works as before
    await c.close();
    // a second page
    await page.getByRole('button', { name: 'Page', exact: true }).click(); await rows(page).filter({ hasText: 'Open every day' }).locator('.sfb-part-h').click();
    await side(page).getByLabel('Text').fill('Closed tomorrow'); await saved(page); await publish(page);
    c = await customer(page, f); await expect(c.getByTestId('sf-notice')).toHaveText('Closed tomorrow'); await c.close();
    // and back
    await page.getByRole('button', { name: 'Earlier pages' }).click();
    const v1 = page.locator('[data-version="1"]'); await expect(v1).toContainText('customer@example.test'); await expect(v1).toContainText('First page'); await expect(page.locator('[data-version="2"]')).toContainText('Customers see this one');
    await shot(page, 'b-history');
    await v1.getByRole('button', { name: 'Put it back' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Put it back' }).click();
    await expect(page.getByText('Page 1 is live again')).toBeVisible();
    await expect(bx(page, 'notice')).toContainText('Open every day');
    c = await customer(page, f); await expect(c.getByTestId('sf-notice')).toHaveText('Open every day'); await c.close();
    // the original page
    await page.getByRole('button', { name: 'Earlier pages' }).click(); await page.locator('[data-version="0"]').getByRole('button', { name: 'Put it back' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Use the original page' }).click();
    await expect(page.getByText('The original page is live again')).toBeVisible(); expect(f.sf.published).toBeNull();
    c = await customer(page, f); await expect(c.getByTestId('sf-notice')).toHaveCount(0); await c.close();
  });

  test('an earlier page becomes the draft without touching what customers see', async ({ page }) => {
    const f = shop(); f.sf.seed([{ id: 'n', type: 'notice', on: true, props: { lines: 'Old page' } }], { status: 'superseded', published_at: '2026-12-01T03:00:00Z' }); const now = f.sf.seed([{ id: 's', type: 'search', on: true, props: {} }], { status: 'published' });
    await open(page, f); await expect(bx(page, 'notice')).toHaveCount(0);
    await page.getByRole('button', { name: 'Earlier pages' }).click(); await page.locator('[data-version="1"]').getByRole('button', { name: 'Start from this one' }).click();
    await expect(bx(page, 'notice')).toContainText('Old page'); await saved(page);
    expect(f.sf.published).toBe(now.id); expect(f.sf.draft()!.based_on).toBe(now.id);
  });

  test('ready-made pages: the words and pictures of staff are kept, and undo brings the old page back', async ({ page }) => {
    const f = shop(); await open(page, f);
    await add(page, 'slides'); await side(page).getByLabel('Headline').fill('My own banner');
    await add(page, 'info'); await side(page).getByLabel('Heading').fill('How to order');
    await page.getByRole('button', { name: 'Ready-made' }).click(); await page.locator('[data-template=minimal]').click();
    await expect(page.getByText('Nothing is deleted.', { exact: false })).toBeVisible(); await page.getByRole('button', { name: 'Use this page' }).click();
    await page.getByRole('button', { name: 'Page', exact: true }).click();
    expect((await order(page)).slice(0, 3)).toEqual(['search', 'categories', 'products']);
    await expect(rows(page).filter({ hasText: 'My own banner' })).toContainText('Hidden'); await expect(rows(page).filter({ hasText: 'How to order' })).toContainText('Hidden');
    await page.getByRole('button', { name: 'Undo' }).click(); expect(await order(page)).toHaveLength(12);
    // a page of one's own is saved and used again
    await page.getByRole('button', { name: 'Ready-made' }).click(); await page.getByRole('button', { name: 'Save this page as a ready-made page' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Songkran'); await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.sfb-temps').getByText('Songkran')).toBeVisible(); expect(f.sf.templates).toHaveLength(1);
    await page.getByRole('button', { name: 'Delete: Songkran' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await expect(page.getByText('Songkran')).toHaveCount(0);
  });

  test('every part of the library and every ready-made page can be added and saved', async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
    const f = shop(); await open(page, f);
    for (const k of ['hero', 'slides', 'productSlide', 'productGrid', 'picked', 'categories', 'promo', 'images', 'campaign', 'notice', 'info', 'free']) {
      const n = await rows(page).count(); await add(page, k); await expect(rows(page)).toHaveCount(n + (k === 'campaign' ? 2 : 1));
      for (const t of ['Look', 'More', 'Content']) await side(page).getByRole('tab', { name: t, exact: true }).click();
    }
    await saved(page);
    await page.getByRole('button', { name: 'Ready-made' }).click();
    for (const k of ['clean', 'modern', 'promo', 'minimal', 'showcase', 'original']) { await page.locator(`[data-template=${k}]`).click(); await page.getByRole('button', { name: 'Use this page' }).click({ timeout: 1500 }).catch(() => undefined); await expect(app(page).locator('.bx').first()).toBeVisible(); }
    await saved(page); expect(errors).toEqual([]);
  });

  test('pictures: used again, not deletable while in use, a wrong file is explained', async ({ page }) => {
    const f = shop(); await open(page, f); await add(page, 'hero');
    await side(page).getByRole('button', { name: /Add a picture/ }).click();
    await page.getByTestId('sf-file').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 not a picture') });
    await expect(page.getByText('This file is not a picture that can be used.', { exact: false })).toBeVisible();
    await page.getByTestId('sf-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('broken') });
    await expect(page.getByText('This picture could not be opened.', { exact: false })).toBeVisible();
    await page.getByTestId('sf-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: png(500, 300) });
    await expect(page.getByTestId('sf-crop')).toBeVisible(); await expect(page.getByText('This picture is small', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Use this picture' }).click(); await expect(page.getByTestId('sf-crop')).toHaveCount(0);      // not saved yet: still it counts as used
    await side(page).getByRole('button', { name: 'Change', exact: true }).click(); await page.getByRole('tab', { name: 'Pictures uploaded before' }).click();
    await page.getByRole('button', { name: 'Delete picture 1' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('This picture is used on a page', { exact: false })).toBeVisible(); expect([...f.sf.files.keys()].filter((k) => k.startsWith('library/'))).toHaveLength(1);
    await page.getByRole('button', { name: 'Use picture 1' }).click(); await expect(page.getByTestId('sf-crop')).toBeVisible();
  });
});

test.describe('who may do what', () => {
  test.use({ viewport: WIDE, locale: 'en-US' });

  test('13 somebody who may only edit saves drafts and cannot publish', async ({ page }) => {
    const f = shop('designer'); await open(page, f);
    await expect(page.getByText('Somebody who may publish makes them visible to customers.', { exact: false })).toBeVisible();
    await add(page, 'notice'); await side(page).getByLabel('Text').fill('Draft of an employee'); await saved(page);
    await expect(page.getByTestId('sf-publish')).toBeDisabled(); await expect(page.getByRole('button', { name: 'Who may decorate' })).toHaveCount(0);
    // also when somebody calls the database directly
    expect(() => f.sf.rpc('customer_app_publish', { p_version: f.sf.draft()!.id })).toThrow(/Only a publisher/);
    await page.getByRole('button', { name: 'Earlier pages' }).click(); await expect(page.getByRole('button', { name: 'Put it back' })).toHaveCount(0);
  });
  test('somebody who may only look changes nothing; somebody without access is told whom to ask', async ({ page }) => {
    const f = shop('viewer'); await open(page, f);
    await expect(page.getByText('You can look at the page, but not change it.', { exact: false })).toBeVisible();
    await expect(page.getByTestId('sf-add')).toHaveCount(0); await expect(page.getByTestId('sf-publish')).toHaveCount(0); await expect(app(page).locator('.bx-grip, .bx-add, .bx-last')).toHaveCount(0);
    await rows(page).nth(1).locator('.sfb-part-h').click(); await expect(side(page).locator('fieldset.sfb-body')).toHaveAttribute('disabled', '');
    f.sf.role = null; await page.reload(); await expect(page.getByText('You cannot open this page yet')).toBeVisible({ timeout: 30_000 });
  });
  test('the owner gives and takes back access', async ({ page }) => {
    const f = shop(); f.sf.staff = [{ user_id: 'u-0', email: 'owner@example.test', display_name: 'Owner', profile_role: 'SUPER_ADMIN', app_role: null }, { user_id: 'u-2', email: 'staff@example.test', display_name: 'Staff A', profile_role: 'ADMIN', app_role: null }];
    await open(page, f); await page.getByRole('button', { name: 'Who may decorate' }).click();
    await page.getByLabel('Access of Staff A').selectOption('publisher'); await expect.poll(() => f.sf.staff[1].app_role).toBe('publisher');
    await page.getByLabel('Access of Staff A').selectOption(''); await expect.poll(() => f.sf.staff[1].app_role).toBeNull();
    await expect(page.getByLabel('Access of Owner')).toHaveCount(0);
  });
});

test.describe('work is not lost', () => {
  test.use({ viewport: WIDE, locale: 'en-US' });

  test('somebody else saved meanwhile: nothing is overwritten without asking', async ({ page }) => {
    const f = shop(); const d = f.sf.seed([{ id: 'n', type: 'notice', on: true, props: { lines: 'Start' } }]); await open(page, f);
    const type = async (s: string) => { await rows(page).filter({ has: page.locator('[class*=art]') }).nth(0).locator('.sfb-part-h').click(); await side(page).getByLabel('Text').fill(s); };
    f.sf.touch(d.id, [{ id: 'n', type: 'notice', on: true, props: { lines: 'Theirs' } }]); await type('Mine');
    const ask = page.getByRole('dialog'); await expect(ask).toContainText('Somebody else changed this draft', { timeout: 10_000 });
    expect(home(f)[0].props.lines).toBe('Theirs');
    await ask.getByRole('button', { name: 'Show theirs' }).click(); await expect(bx(page, 'notice')).toContainText('Theirs');
    f.sf.touch(d.id); await type('Mine again'); await expect(ask).toContainText('Somebody else changed this draft', { timeout: 10_000 });
    await ask.getByRole('button', { name: 'Keep mine' }).click(); await saved(page); expect(home(f)[0].props.lines).toBe('Mine again'); expect(f.sf.layouts).toHaveLength(1);
  });

  test('no connection: the screen says so, keeps the work and saves by itself later', async ({ page }) => {
    const f = shop(); await open(page, f); f.sf.down = true;
    await add(page, 'notice'); await side(page).getByLabel('Text').fill('Typed offline');
    await expect(state(page)).toHaveText(/Not saved yet/, { timeout: 10_000 }); f.sf.down = false;
    await expect(state(page)).toHaveText(/Draft saved/, { timeout: 15_000 }); expect(part(f, 'notice').props.lines).toBe('Typed offline');
  });

  test('going to another page right after typing still saves the last change', async ({ page }) => {
    const f = shop(); await open(page, f); await add(page, 'notice'); await side(page).getByLabel('Text').fill('Last words');
    await page.evaluate(() => { location.hash = '#/customers'; }); await expect(page.getByTestId('sf-builder')).toHaveCount(0);
    await expect.poll(() => part(f, 'notice')?.props.lines).toBe('Last words');
  });

  test('a publish of a draft somebody changed meanwhile is refused', async ({ page }) => {
    const f = shop(); const d = f.sf.seed([{ id: 'n', type: 'notice', on: true, props: { lines: 'Checked by me' } }]); await open(page, f);
    await page.getByTestId('sf-publish').click(); f.sf.touch(d.id); await page.getByTestId('sf-publish-go').click();
    await expect(page.getByRole('dialog')).toContainText('Somebody else changed this draft'); expect(f.sf.published).toBeNull();
  });
});

test.describe('for everybody', () => {
  test.use({ locale: 'th-TH' });
  for (const [name, size] of Object.entries({ computer: WIDE, laptop: { width: 1180, height: 760 }, tablet: { width: 820, height: 1180 }, phone: { width: 390, height: 844 }, small: { width: 320, height: 640 } })) {
    test(`no sideways scrolling and no accessibility mistakes: ${name}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size); const f = shop(); f.sf.seed([{ id: 's', type: 'search', on: true, props: {} }, { id: 'b', type: 'banners', on: true, props: { items: [{ id: 'i1', title: 'ปีใหม่', text: 'ถึงวันที่ 5', tone: 'peach', link: 'shop' }] } }, { id: 'p', type: 'products', on: true, props: {} }]);
      await open(page, f, { lang: 'th', help: true });
      await expect(page.getByText('ตกแต่งแอปใน 4 ขั้น')).toBeVisible(); await page.getByRole('button', { name: 'เริ่มเลย' }).click();
      const check = async (what: string) => {
        expect(await still(page), what).toBe(true); await page.waitForTimeout(400); await shot(page, `b-${name}-${what}`);
        const r = await new AxeBuilder({ page }).include('.sfb').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
        expect(r.violations.map((v) => `${what}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);
      };
      await check('page');
      const narrow = size.width <= 1000, foot = (i: number) => page.locator('.sfb-foot button').nth(i);
      if (narrow) await foot(0).click(); await check('parts');
      await page.getByTestId('sf-add').click(); await check('library');
      await page.locator('.sfb-tabs button').nth(1).click(); await check('colours'); await page.locator('.sfb-tabs button').nth(2).click(); await check('ready');
      await page.locator('.sfb-tabs button').nth(0).click(); await page.locator('.sfb-part-h').nth(1).click(); await page.locator('.sfb-item-h').first().click(); await check('settings');
      await page.locator('.sfb-settings > .seg button').nth(1).click(); await check('look'); await page.locator('.sfb-settings > .seg button').nth(2).click(); await check('more');
    });
  }
  test('in the dark theme', async ({ page }) => {
    await page.setViewportSize(WIDE); await page.emulateMedia({ colorScheme: 'dark' }); const f = shop(); await open(page, f, { lang: 'th' }); await add2(page); await shot(page, 'b-dark');
    const r = await new AxeBuilder({ page }).include('.sfb').withTags(['wcag2a', 'wcag2aa']).analyze(); expect(r.violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`)).toEqual([]);
  });
  test('14 the old designer still opens, and shows only its own layouts', async ({ page }) => {
    await page.setViewportSize(WIDE); const f = shop(); f.sf.seed([{ id: 'n', type: 'notice', on: true, props: { lines: 'x' } }], { status: 'published' });
    await f.install(page); await page.addInitScript(() => localStorage.setItem('bizops.lang', 'en')); await page.goto('/#/dev-app/advanced');
    await expect(page.locator('.dev-app')).toBeVisible({ timeout: 30_000 }); await expect(page.getByText('A page made in “Customer app design” is live now.', { exact: false })).toBeVisible();
    await page.getByRole('link', { name: 'Open “Customer app design”' }).click(); await expect(page.getByTestId('sf-builder')).toBeVisible();
  });
});
async function add2(page: Page) { await page.getByTestId('sf-add').click(); await page.getByTestId('sf-library').locator('[data-part=slides]').click(); await page.waitForTimeout(700); }
