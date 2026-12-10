import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.APP_URL || "http://127.0.0.1:3000";
const adminUsername = process.env.TEST_ADMIN_USERNAME || "admin";
const adminPassword = process.env.TEST_ADMIN_PASSWORD || "admin123";
const browser = await chromium.launch({ headless: true });
const cleanupContext = await browser.newContext();
let adminToken = "";
let originalEmployee;
const testNames = new Set();

async function post(context, payload, token, expectedStatus = 200) {
  const response = await context.request.post(`${baseUrl}/api/app`, { data: { ...payload, ...(token ? { __session: token } : {}) } });
  const body = await response.json();
  assert.equal(response.status(), expectedStatus, `${payload.action}: ${body.error || "unexpected response"}`);
  return body;
}
async function readDashboard() {
  const response = await cleanupContext.request.post(`${baseUrl}/api/app`, { data: { action: "session", __session: adminToken } });
  const body = await response.json();
  assert.equal(response.status(), 200, body.error);
  return body.data;
}
async function restoreEmployee() {
  if (!adminToken || !originalEmployee) return;
  const current = (await readDashboard()).employees.find(person => person.id === originalEmployee.id);
  if (current && testNames.has(current.name)) {
    await post(cleanupContext, {
      action: "updateEmployee", id: originalEmployee.id, name: originalEmployee.name,
      username: originalEmployee.username,
      useCustom: originalEmployee.baseCents !== null || originalEmployee.commissionBps !== null,
      baseCents: originalEmployee.baseCents, commissionBps: originalEmployee.commissionBps,
    }, adminToken);
  }
}
async function login(app, page) {
  await app.getByPlaceholder("Ваш логин").fill(adminUsername);
  await app.getByPlaceholder("Введите пароль").fill(adminPassword);
  const pending = page.waitForResponse(response => response.url().endsWith("/api/app") && response.request().method() === "POST" && response.request().postDataJSON()?.action === "login");
  await app.getByRole("button", { name: "Войти в кабинет" }).click();
  const response = await pending;
  const body = await response.json();
  assert.equal(response.status(), 200, body.error);
  await app.locator(".app-shell").waitFor();
  return body.sessionToken;
}
async function navigateTeam(app, width) {
  if (width < 900) await app.locator(".menu-toggle").click();
  await app.locator(".sidebar-nav").getByRole("button", { name: "Сотрудники", exact: true }).click();
  await app.locator(`.employee-card[data-employee-id="${originalEmployee.id}"]`).waitFor();
}
async function openNameDialog(app, selector) {
  await selector.click();
  return app.getByRole("dialog", { name: "Изменить имя сотрудника" });
}
async function verifyOnServer(name) {
  const employee = (await readDashboard()).employees.find(person => person.id === originalEmployee.id);
  assert.equal(employee.name, name);
  assert.equal(employee.username, originalEmployee.username);
  return employee;
}

try {
  const loginResult = await post(cleanupContext, { action: "login", username: adminUsername, password: adminPassword });
  adminToken = loginResult.sessionToken;
  originalEmployee = loginResult.data.employees[0];
  assert(originalEmployee, "Для проверки нужен хотя бы один сотрудник");
  const compatibilityName = "Проверка-совместимости";
  testNames.add(compatibilityName);
  const compatibility = await post(cleanupContext, { action: "renameEmployee", id: originalEmployee.id, name: compatibilityName }, adminToken);
  assert.deepEqual(compatibility.employee, { id: originalEmployee.id, name: compatibilityName });
  assert.equal(compatibility.data.employees.find(person => person.id === originalEmployee.id)?.name, compatibilityName);
  await restoreEmployee();
  console.log("PASS compatibility: подтверждение имени для старой и новой версии интерфейса");

  for (const scenario of [
    { label: "desktop", width: 1366, embedded: false, storageDisabled: false },
    { label: "mobile iframe", width: 390, embedded: true, storageDisabled: false },
    { label: "iframe без хранилища", width: 1366, embedded: true, storageDisabled: true },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: 740 } });
    const requests = [];
    let failNextRename = false;
    const pageErrors = [];
    try {
      await context.route(`${baseUrl}/api/app`, async route => {
        const request = route.request();
        const headers = { ...request.headers(), cookie: "" };
        delete headers.authorization;
        delete headers["x-smena-session"];
        const payload = request.method() === "POST" ? request.postDataJSON() : null;
        if (payload) requests.push({ action: payload.action, hasBodySession: /^[a-f0-9]{64}$/.test(payload.__session || "") });
        if (payload?.action === "renameEmployee" && failNextRename) {
          failNextRename = false;
          await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Временная ошибка сохранения" }) });
          return;
        }
        const response = await route.fetch({ headers });
        const responseHeaders = { ...response.headers() };
        delete responseHeaders["set-cookie"];
        await context.clearCookies();
        await route.fulfill({ response, headers: responseHeaders });
      });
      if (scenario.storageDisabled) await context.addInitScript(() => {
        Object.defineProperty(window, "sessionStorage", { configurable: true, get() { throw new DOMException("Storage is disabled", "SecurityError"); } });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on("pageerror", error => pageErrors.push(error.message));
      let app = page;
      if (scenario.embedded) {
        await context.route("https://preview-container.test/", route => route.fulfill({ contentType: "text/html", body: `<html><body style="margin:0"><iframe src="${baseUrl}" style="width:100vw;height:100vh;border:0"></iframe></body></html>` }));
        await page.goto("https://preview-container.test/");
        app = page.frames().find(frame => frame.url().startsWith(baseUrl));
        assert(app, "Предпросмотр должен загрузиться во фрейме");
      } else await page.goto(baseUrl);

      const loginToken = await login(app, page);
      assert.equal((await context.cookies(baseUrl)).length, 0, "Проверяем работу полностью без cookie");
      const testName = `Проверка-${scenario.width}-${scenario.storageDisabled ? "память" : "связь"}`;
      testNames.add(testName);
      const nameButton = app.locator(".team-mini-grid").getByRole("button", { name: `Изменить имя: ${originalEmployee.name}` });
      const dialog = await openNameDialog(app, nameButton);
      await dialog.getByLabel("Имя сотрудника", { exact: true }).fill(testName);
      if (scenario.label === "desktop") {
        failNextRename = true;
        await dialog.getByRole("button", { name: "Сохранить имя" }).click();
        await dialog.getByRole("alert").waitFor();
        assert.equal(await dialog.getByRole("alert").innerText(), "Временная ошибка сохранения");
        assert.equal(await dialog.getByLabel("Имя сотрудника", { exact: true }).inputValue(), testName);
        await verifyOnServer(originalEmployee.name);
      }
      await dialog.getByRole("button", { name: "Сохранить имя" }).click();
      await dialog.waitFor({ state: "hidden" });
      await app.locator(".team-mini-grid").getByRole("button", { name: `Изменить имя: ${testName}` }).waitFor();
      await app.locator(".team-mini-grid").getByText("Имя сохранено", { exact: true }).waitFor();
      const updated = await verifyOnServer(testName);
      assert.equal(updated.baseCents, originalEmployee.baseCents);
      assert.equal(updated.commissionBps, originalEmployee.commissionBps);
      assert(requests.some(request => request.action === "renameEmployee" && request.hasBodySession), "Сессия должна передаваться даже без заголовков");

      if (!scenario.storageDisabled) {
        await app.goto(baseUrl);
        await app.locator(".app-shell").waitFor();
        assert(requests.some(request => request.action === "session" && request.hasBodySession), "Повторное открытие должно восстановить сессию из тела запроса");
        await app.locator(".team-mini-grid").getByRole("button", { name: `Изменить имя: ${testName}` }).waitFor();
      }
      await navigateTeam(app, scenario.width);
      const card = app.locator(`.employee-card[data-employee-id="${originalEmployee.id}"]`);
      assert.equal(await card.locator("h3").innerText(), testName);
      await card.getByRole("button", { name: "Изменить имя", exact: true }).click();
      const backDialog = app.getByRole("dialog", { name: "Изменить имя сотрудника" });
      await backDialog.getByLabel("Имя сотрудника", { exact: true }).fill(originalEmployee.name);
      await backDialog.getByRole("button", { name: "Сохранить имя" }).click();
      await backDialog.waitFor({ state: "hidden" });
      await verifyOnServer(originalEmployee.name);
      assert.equal(await card.locator("h3").innerText(), originalEmployee.name);
      await card.getByText("Изменения сохранены", { exact: true }).waitFor();
      await app.locator(".topbar").getByRole("button", { name: "Выйти из аккаунта", exact: true }).click();
      await app.getByPlaceholder("Ваш логин").waitFor();
      await post(cleanupContext, { action: "renameEmployee", id: originalEmployee.id, name: "Недопустимо" }, loginToken, 401);
      assert.deepEqual(pageErrors, []);
      console.log(`PASS ${scenario.label}: сохранение, ошибка с повторной попыткой, подтверждение и отзыв сессии без cookie/заголовков`);
    } finally {
      await context.close();
      await restoreEmployee();
    }
  }

  // Two open cabinets must display a renamed user without relogging.
  const contextA = await browser.newContext({ viewport: { width: 1366, height: 740 } });
  const contextB = await browser.newContext({ viewport: { width: 1366, height: 740 } });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    pageA.setDefaultTimeout(15000); pageB.setDefaultTimeout(15000);
    await pageA.goto(baseUrl); await login(pageA, pageA);
    await pageB.goto(baseUrl); await login(pageB, pageB);
    const renamed = "Проверка-синхронизации"; testNames.add(renamed);
    await pageA.bringToFront();
    const dialog = await openNameDialog(pageA, pageA.locator(".team-mini-grid").getByRole("button", { name: `Изменить имя: ${originalEmployee.name}` }));
    await dialog.getByLabel("Имя сотрудника", { exact: true }).fill(renamed);
    await dialog.getByRole("button", { name: "Сохранить имя" }).click();
    await dialog.waitFor({ state: "hidden" });
    await pageB.bringToFront();
    await pageB.locator(".team-mini-grid").getByRole("button", { name: `Изменить имя: ${renamed}` }).waitFor({ timeout: 12000 });
    await verifyOnServer(renamed);
    console.log("PASS two cabinets: имя обновляется в другом открытом кабинете при возвращении на вкладку");
  } finally { await contextA.close(); await contextB.close(); await restoreEmployee(); }

  // Legacy employee with one inherited rate must be editable without silent native validation or changing rates.
  const partialName = "Проверка-условий"; testNames.add(partialName);
  await post(cleanupContext, { action: "updateEmployee", id: originalEmployee.id, name: partialName, username: originalEmployee.username, useCustom: true, baseCents: null, commissionBps: 1350 }, adminToken);
  const partialContext = await browser.newContext({ viewport: { width: 1366, height: 740 } });
  try {
    const page = await partialContext.newPage(); page.setDefaultTimeout(15000);
    await page.goto(baseUrl); await login(page, page); await navigateTeam(page, 1366);
    const card = page.locator(`.employee-card[data-employee-id="${originalEmployee.id}"]`);
    await card.getByRole("button", { name: "Логин и условия" }).click();
    const modal = page.locator(".modal-backdrop");
    const renamed = "Проверка-имени-и-условий"; testNames.add(renamed);
    await modal.getByPlaceholder("Например, Иван").fill(renamed);
    assert.notEqual(await modal.locator(".custom-rates input").first().inputValue(), "", "Наследуемая ставка должна отображаться в форме");
    await modal.getByRole("button", { name: "Сохранить сотрудника" }).click();
    await modal.waitFor({ state: "hidden" });
    assert.equal(await card.locator("h3").innerText(), renamed);
    const updated = await verifyOnServer(renamed);
    assert.equal(updated.baseCents, null, "Наследуемая ставка должна остаться наследуемой");
    assert.equal(updated.commissionBps, 1350);
    console.log("PASS full settings: имя сохранено, индивидуальный процент и наследуемая ставка не изменились");
  } finally { await partialContext.close(); await restoreEmployee(); }
} finally {
  await restoreEmployee();
  if (adminToken) await post(cleanupContext, { action: "logout" }, adminToken);
  await cleanupContext.close();
  await browser.close();
}
