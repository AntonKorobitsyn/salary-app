import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.APP_URL || "http://127.0.0.1:3000";
const adminUsername = process.env.TEST_ADMIN_USERNAME || "admin";
const adminPassword = process.env.TEST_ADMIN_PASSWORD || "admin123";
const employeePassword = process.env.TEST_EMPLOYEE_PASSWORD || "123456";
const browser = await chromium.launch({ headless: true });
const cleanupContext = await browser.newContext();
let adminToken;
let employee;
const pendingNames = new Set();

async function rawPost(context, payload, token, status = 200) {
  const response = await context.request.post(`${baseUrl}/api/app`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}, data: payload,
  });
  const result = await response.json();
  assert.equal(response.status(), status, `${payload.action}: ${result.error || "unexpected status"}`);
  return result;
}

async function serverData() {
  const response = await cleanupContext.request.get(`${baseUrl}/api/app`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(response.status(), 200);
  const body = await response.json();
  assert.equal(body.authenticated, true);
  return body.data;
}

async function login(app, page, username, password) {
  await app.getByPlaceholder("Ваш логин").fill(username);
  await app.getByPlaceholder("Введите пароль").fill(password);
  const responsePromise = page.waitForResponse(response => response.url().endsWith("/api/app") && response.request().method() === "POST" && response.request().postDataJSON()?.action === "login");
  await app.getByRole("button", { name: "Войти в кабинет" }).click();
  const response = await responsePromise;
  const body = await response.json();
  assert.equal(response.status(), 200, body.error);
  assert.match(body.sessionToken, /^[a-f0-9]{64}$/);
  await app.locator(".app-shell").waitFor();
  return body;
}

async function openTeam(app, width) {
  if (width < 900) await app.locator(".menu-toggle").click();
  await app.locator(".sidebar-nav").getByRole("button", { name: "Сотрудники", exact: true }).click();
  await app.locator(`.employee-card[data-employee-id="${employee.id}"]`).waitFor();
}

async function rename(app, name) {
  const card = app.locator(`.employee-card[data-employee-id="${employee.id}"]`);
  await card.getByRole("button", { name: "Изменить имя", exact: true }).click();
  const dialog = app.getByRole("dialog", { name: "Изменить имя сотрудника" });
  await dialog.getByLabel("Имя сотрудника", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Сохранить имя", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await card.locator("h3").innerText(), name);
}

async function logout(app) {
  await app.locator(".topbar").getByRole("button", { name: "Выйти из аккаунта", exact: true }).click();
  await app.getByPlaceholder("Ваш логин").waitFor();
}

try {
  const initial = await rawPost(cleanupContext, { action: "login", username: adminUsername, password: adminPassword });
  adminToken = initial.sessionToken;
  employee = initial.data.employees[0];
  assert(employee, "Для теста нужен сотрудник");
  assert.equal("passwordHash" in initial.data.user, false);
  const originalIds = initial.data.employees.map(person => person.id);

  for (const scenario of [
    { name: "cookies-disabled", embedded: false, storageDisabled: false, width: 1366 },
    { name: "iframe-cookies-disabled", embedded: true, storageDisabled: false, width: 390 },
    { name: "iframe-cookies-and-storage-disabled", embedded: true, storageDisabled: true, width: 1366 },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: 740 } });
    const protectedRequests = [];
    const pageErrors = [];
    try {
      // Simulate a browser/proxy that never forwards Cookie or accepts Set-Cookie.
      // Authorization is intentionally preserved, just like normal request headers.
      await context.route(`${baseUrl}/api/app`, async route => {
        const request = route.request();
        const headers = { ...request.headers(), cookie: "" };
        const payload = request.method() === "POST" ? request.postDataJSON() : null;
        if (payload && !["login", "logout"].includes(payload.action)) protectedRequests.push({ action: payload.action, hasSession: /^Bearer [a-f0-9]{64}$/.test(headers.authorization || "") });
        const response = await route.fetch({ headers });
        const responseHeaders = { ...response.headers() };
        delete responseHeaders["set-cookie"];
        await context.clearCookies();
        await route.fulfill({ response, headers: responseHeaders });
      });
      if (scenario.storageDisabled) {
        await context.addInitScript(() => {
          Object.defineProperty(window, "sessionStorage", { configurable: true, get() { throw new DOMException("Storage is disabled", "SecurityError"); } });
        });
      }
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on("pageerror", error => pageErrors.push(error.message));
      let app = page;
      if (scenario.embedded) {
        await context.route("https://preview-container.test/", route => route.fulfill({ contentType: "text/html", body: `<html><body style="margin:0"><iframe src="${baseUrl}" style="border:0;width:100vw;height:100vh"></iframe></body></html>` }));
        await page.goto("https://preview-container.test/");
        app = page.frames().find(frame => frame.url().startsWith(baseUrl));
        assert(app);
      } else await page.goto(baseUrl);

      const authenticated = await login(app, page, adminUsername, adminPassword);
      assert.equal((await context.cookies(baseUrl)).length, 0);
      if (!scenario.storageDisabled) {
        await app.goto(baseUrl);
        await app.locator(".app-shell").waitFor();
      }
      await openTeam(app, scenario.width);
      const temporaryName = `Проверка без cookie ${scenario.width}`;
      pendingNames.add(temporaryName);
      await rename(app, temporaryName);
      const data = await serverData();
      const changed = data.employees.find(person => person.id === employee.id);
      assert.equal(changed.name, temporaryName);
      assert.equal(changed.username, employee.username);
      assert.equal(changed.baseCents, employee.baseCents);
      assert.equal(changed.commissionBps, employee.commissionBps);
      assert.deepEqual(data.employees.map(person => person.id), originalIds);
      if (!scenario.storageDisabled) {
        await app.goto(baseUrl);
        await app.locator(".app-shell").waitFor();
        await openTeam(app, scenario.width);
        assert.equal(await app.locator(`.employee-card[data-employee-id="${employee.id}"] h3`).innerText(), temporaryName);
      }
      await rename(app, employee.name);
      pendingNames.delete(temporaryName);
      assert(protectedRequests.length >= 2 && protectedRequests.every(request => request.hasSession), "Каждое сохранение должно содержать подтверждение сессии");
      await logout(app);
      await rawPost(context, { action: "renameEmployee", id: employee.id, name: "Недопустимо" }, authenticated.sessionToken, 401);
      if (!scenario.storageDisabled) {
        assert.equal(await app.evaluate(() => sessionStorage.getItem("smena.session.v3")), null);
        await app.goto(baseUrl);
        await app.getByPlaceholder("Ваш логин").waitFor();
      }
      const staff = await login(app, page, employee.username, employeePassword);
      assert.equal(staff.data.user.id, employee.id);
      assert.equal(staff.data.user.role, "employee");
      await rawPost(context, { action: "renameEmployee", id: employee.id, name: "Недопустимо", role: "admin" }, staff.sessionToken, 403);
      await logout(app);
      assert.deepEqual(pageErrors, []);
      console.log(`PASS ${scenario.name}: переименование, проверка в БД, выход, отзыв ключа и смена пользователя`);
    } finally { await context.close(); }
  }

  const context = await browser.newContext({ viewport: { width: 1366, height: 740 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(baseUrl);
    const session = await login(page, page, adminUsername, adminPassword);
    await openTeam(page, 1366);
    await rawPost(context, { action: "logout" }, session.sessionToken);
    const card = page.locator(`.employee-card[data-employee-id="${employee.id}"]`);
    await card.getByRole("button", { name: "Изменить имя", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Изменить имя сотрудника" });
    await dialog.getByLabel("Имя сотрудника", { exact: true }).fill("Не должно сохраниться");
    await dialog.getByRole("button", { name: "Сохранить имя", exact: true }).click();
    await page.getByPlaceholder("Ваш логин").waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.match(await page.locator(".form-error").innerText(), /Сессия завершилась/);
    assert.equal((await serverData()).employees.find(person => person.id === employee.id).name, employee.name);
    console.log("PASS revoked-session: истёкшая сессия открывает форму входа и не оставляет ложный кабинет администратора");
  } finally { await context.close(); }
} finally {
  if (employee && adminToken) {
    const current = (await serverData()).employees.find(person => person.id === employee.id);
    if (current && pendingNames.has(current.name)) await rawPost(cleanupContext, { action: "renameEmployee", id: employee.id, name: employee.name }, adminToken);
    await rawPost(cleanupContext, { action: "logout" }, adminToken);
  }
  await cleanupContext.close();
  await browser.close();
}
