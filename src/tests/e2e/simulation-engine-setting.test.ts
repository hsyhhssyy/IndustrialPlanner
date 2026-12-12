import { expect, test } from "./harness/fixture";

for (const savedValue of [false, true]) {
  test(`旧求解器偏好为 ${savedValue} 时地区仍采用 Factorio Dense`, async ({ page }) => {
    await page.addInitScript((value) => {
      localStorage.setItem("v3-app-settings", JSON.stringify({ debugMode: true }));
      localStorage.setItem("v3-user-settings-dialog", JSON.stringify({
        selectedGroupId: "debug",
        values: { "debug-legacy-simulation-engine": value },
      }));
    }, savedValue);
    await page.goto("/");
    for (const [baseId, regionName] of [["wuling_protocol_core", /^武陵/], ["valley4_protocol_core", /^四号谷地/]] as const) {
      const baseButton = page.locator('[data-ui-button-id="base-current-select"]');
      if (!(await baseButton.isVisible())) await page.getByTitle("基地", { exact: true }).click();
      await baseButton.click();
      const dialog = page.getByRole("dialog", { name: "选择基地", exact: true });
      await dialog.getByRole("button", { name: "返回地区", exact: true }).click();
      await dialog.getByRole("button", { name: regionName }).click();
      await dialog.locator(`[data-base-id="${baseId}"]`).click();
      await expect(dialog).toBeHidden();
      await expect.poll(() => page.evaluate(() => ({
        baseId: window.__test__?.getAppState().baseId,
        engineKind: window.__test__?.getAppState().engineKind,
      }))).toEqual({ baseId, engineKind: "factorio-dense" });
    }

    await page.getByRole("button", { name: "设置", exact: true }).click();
    await expect(page.locator("#setting-debug-legacy-simulation-engine")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "重新加载并应用" })).toHaveCount(0);
  });
}
