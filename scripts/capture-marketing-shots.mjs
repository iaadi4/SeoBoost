// Captures the product screenshots used on the marketing pages.
//
// Every image is a real screenshot of the public sample report
// (/sample-report), which is rendered from the bundled sample scan. Nothing
// is drawn by hand, so run this again after changing the report UI or the
// sample scan:
//
//   pnpm dev                      # or: pnpm build && pnpm start
//   node scripts/capture-marketing-shots.mjs http://localhost:3000
//
// Needs Playwright's Chromium: pnpm exec playwright install chromium
// (or point CHROMIUM_PATH at a Chromium binary).
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '')
const outDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'public',
  'shots'
)

// The site header, the intro above the report, the dark band behind them and
// the development overlay are not part of the product, so they stay out of
// the pictures. Nothing inside the report is changed.
const HIDE = `
  body > div > header, nextjs-portal, [data-shot-hide], [data-ink][aria-hidden] {
    display: none !important;
  }
  main { --report-sticky-top: 0px !important; }
  html { scroll-behavior: auto !important; scroll-padding-top: 0 !important; }
  *, *::before, *::after { animation: none !important; transition: none !important; }
`

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}
)

async function openReport(width, height) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 2,
  })
  await page.goto(`${base}/sample-report`, { waitUntil: 'networkidle' })
  await page.addStyleTag({ content: HIDE })
  await page.evaluate(() => document.fonts.ready)
  return page
}

/** Scroll so `locator` starts `offset` px below the top of the viewport. */
async function scrollTo(page, locator, offset) {
  const top = await locator.evaluate(
    (el) => el.getBoundingClientRect().top + window.scrollY
  )
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, top - offset))
  await page.waitForTimeout(200)
}

function file(name) {
  return path.join(outDir, `${name}.png`)
}

function wrote(name) {
  console.log('wrote', path.relative(process.cwd(), file(name)))
}

/** The whole viewport. */
async function shootViewport(page, name) {
  await page.screenshot({ path: file(name) })
  wrote(name)
}

/**
 * One element, or the span from `locator` to `until`, cut off at `maxHeight`.
 * The element is scrolled clear of the report's sticky tab bar first.
 */
async function shootElement(page, name, locator, { until, maxHeight } = {}) {
  await scrollTo(page, locator, 72)
  const box = await locator.boundingBox()
  const end = until ? await until.boundingBox() : box
  if (!box || !end) throw new Error(`${name}: element not found`)
  const bottom = end.y + end.height
  const height = Math.min(bottom - box.y, maxHeight ?? Infinity)
  await page.screenshot({
    path: file(name),
    clip: { x: box.x, y: box.y, width: box.width, height },
  })
  wrote(name)
}

function panel(page, heading) {
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: heading, exact: true }) })
    .first()
}

await mkdir(outDir, { recursive: true })

// The report as it opens: score, verdict, counts, what to fix first.
{
  const page = await openReport(1120, 1040)
  await scrollTo(page, page.locator('main header.bento'), 28)
  await shootViewport(page, 'overview')
  await page.close()
}

// The score card on its own, as it looks on a phone.
{
  const page = await openReport(460, 1400)
  await shootElement(page, 'score', page.locator('main header.bento'))
  await shootElement(page, 'coverage', panel(page, 'What was crawled'))
  await page.close()
}

// One issue opened: why it matters, the fix as code, the pages it is on.
{
  const page = await openReport(980, 1500)
  await page.locator('#tab-issues').click()
  const issue = page.locator('#check-mixed-content')
  await issue.locator('button[aria-expanded]').first().click()
  await shootElement(page, 'issue', issue, { maxHeight: 820 })
  await page.close()
}

// Every crawled URL in one table.
{
  const page = await openReport(980, 1500)
  await page.locator('#tab-pages').click()
  const table = page.locator('#panel-pages table')
  await shootElement(
    page,
    'pages',
    table.locator('xpath=ancestor::div[contains(@class,"rounded")][1]'),
    { maxHeight: 700 }
  )
  await page.close()
}

// One page's details, as the drawer shows them on a phone.
{
  const page = await openReport(520, 860)
  await page.locator('#tab-pages').click()
  await page
    .locator(
      '#panel-pages [role="button"], #panel-pages button, #panel-pages tr'
    )
    .filter({ hasText: 'historical-fiction' })
    .first()
    .click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(800)
  await shootViewport(page, 'page-detail')
  await page.close()
}

// The internal link graph: totals, and how deep the pages sit.
{
  const page = await openReport(500, 1700)
  await page.locator('#tab-links').click()
  await shootElement(
    page,
    'links-totals',
    page.locator('#panel-links section').first()
  )
  await shootElement(page, 'links-depth', panel(page, 'Click depth'))
  await page.close()
}

await browser.close()
