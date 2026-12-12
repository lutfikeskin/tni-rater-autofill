import path from 'node:path';
// Save the current layout and the same view at a side panel's width.
/**
 * @param {import('playwright').Page} page
 */
export async function screenshotPair(page, name, fullPage = false) {
  const shot = (suffix, fullPage) =>
    page.screenshot({
      path: path.join(process.argv[2], name + suffix + '.png'),
      fullPage,
      animations: 'disabled',
    });
  await shot('', fullPage);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 380, height: 860 });
  await shot('-narrow', false);
  await page.setViewportSize(size);
}
