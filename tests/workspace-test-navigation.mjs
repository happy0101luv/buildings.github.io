export async function openSection(page, route) {
  if (route === "profile" || await page.locator("#workspaceTabs").isVisible()) {
    // These tests enter a business or settings route directly when switching modules.
    await page.evaluate(async route => {
      await window.wanwuReady;
      navigate(route);
    }, route);
    return;
  }
  await page.locator(`#tabbar [data-route="${route}"]`).click();
}
