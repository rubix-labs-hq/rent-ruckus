import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const base = process.env.SITE_URL || 'http://127.0.0.1:8400/rent-ruckus/';
const canonical = 'https://rubix-labs-hq.github.io/rent-ruckus/';
const webCampaign = 'utm_source=cross_rr&utm_medium=web&utm_campaign=more_games';
const games = [
  ['Stellar Nexus: Zero Hour', 'https://stellar-nexus-game.vercel.app/', '6757282329', 'com.aryarashid.stellarnexus'],
  ['Perihelion: Comet Heist', 'https://aryarashid.github.io/perihelion-site/', '6838392790', 'games.perihelion.app'],
  ['Stratus: Cloud Sea', 'https://stratus-game.vercel.app/', '6840867894', 'games.stratus.app'],
  ['All Clankers Must Die', 'https://all-clankers-must-die.vercel.app/'],
  ['Bizarro Melee', 'https://bizarro-melee.vercel.app/'],
];
const stores = [
  'https://apps.apple.com/app/id6838391936?pt=127784283&ct=site-home&mt=8',
  'https://play.google.com/store/apps/details?id=app.rentruckus.game&referrer=utm_source%3Dsite-home',
];
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const urls = new Set();

try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390, hasTouch: width === 390,
    });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    const response = await page.goto(base);
    assert.equal(response.status(), 200);
    const html = await response.text();
    for (const marker of ['How it works', 'More Games from Rubix Labs', 'utm_source=cross_rr']) {
      assert.ok(html.includes(marker), 'Missing static HTML: ' + marker);
    }
    const overview = page.getByRole('region', { name: 'How it works' });
    const promo = page.getByRole('region', { name: 'More Games from Rubix Labs' });
    assert.equal(await overview.isVisible(), true);
    const hero = page.locator('.cta-row');
    assert.deepEqual(await hero.locator('a[href^="https:"]').evaluateAll(as => as.map(a => a.href)), stores);
    const heroBox = await hero.boundingBox();
    assert.ok(heroBox.y + heroBox.height <= (await overview.boundingBox()).y);
    assert.ok((await promo.boundingBox()).y > (await overview.boundingBox()).y);
    assert.equal(await promo.getByRole('listitem').count(), games.length);
    for (const [i, [name, web, apple, play]] of games.entries()) {
      const row = promo.getByRole('listitem').nth(i);
      assert.equal(await row.getByRole('heading', { name, exact: true }).count(), 1);
      const expected = [['Play on web', web + '?' + webCampaign]];
      if (apple) expected.push(
        ['App Store', 'https://apps.apple.com/us/app/id' + apple + '?pt=127784283&ct=cross-rr&mt=8'],
        ['Google Play', 'https://play.google.com/store/apps/details?id=' + play + '&' + webCampaign],
      );
      assert.equal(await row.getByRole('link').count(), expected.length);
      for (const [label, href] of expected) {
        const link = row.getByRole('link', { name: label + ' for ' + name, exact: true });
        assert.equal(await link.getAttribute('href'), href);
        const { width: w, height: h } = await link.boundingBox();
        assert.ok(w >= 44 && h >= 44);
        await link.focus();
        assert.ok(await link.evaluate(a => a.matches(':focus-visible')));
      }
    }
    const schema = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    assert.equal(schema['@type'], 'VideoGame');
    assert.equal(schema.url, canonical);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), canonical);
    for (const [field, value] of Object.entries({
      url: canonical, title: await page.title(), description: schema.description, image: schema.image,
    })) assert.equal(await page.locator('meta[property="og:' + field + '"]').getAttribute('content'), value);
    const img = await page.evaluate(async () => {
      const img = new Image();
      img.src = new URL('img/share.jpg', location.href);
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    });
    assert.deepEqual(img, [1200, 630]);
    for (const href of await page.locator('a[href]').evaluateAll(as => as.map(a => a.href.split('#')[0]))) urls.add(href);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.equal(await page.locator('canvas').count(), 0);
    await page.locator('#play').click();
    assert.equal(page.url(), new URL('play/', base).href);
    await page.locator('#drop').click();
    await page.waitForFunction(() => document.querySelector('#modal').hidden || !document.querySelector('#modal').getClientRects().length);
    assert.ok(await page.locator('canvas#view').isVisible());
    assert.equal(await page.locator('[href*="cross_rr"], [href*="cross-rr"], #more-games').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.deepEqual(errors, []);
    console.log(width + 'px: homepage, link labels, metadata, overflow and playable canvas passed');
    await page.close();
  }
} finally {
  await browser.close();
}

if (process.env.CHECK_HTTP === '1') {
  for (const url of urls) {
    const status = execFileSync('curl', ['-sSL', '--max-time', '45', '--retry', '2', '-o', '/dev/null', '-w', '%{http_code}', url], { encoding: 'utf8' });
    console.log(status, url);
    assert.equal(status, '200', url);
  }
}
