/** Test helper for an existing Playwright page. Keep axe out of the app and service worker. */
import axe from 'axe-core'
export async function checkAccessibility(page) {
  if (!await page.evaluate(() => !!window.axe)) await page.addScriptTag({ content: axe.source })
  await page.evaluate(() => document.fonts.ready)
  return page.evaluate(async () => {
    const results = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }
    })
    return results.violations.map(({ id, impact, nodes }) => ({
      id, impact, targets: nodes.map(node => node.target)
    }))
  })
}
