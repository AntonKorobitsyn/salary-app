import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.APP_URL || "http://127.0.0.1:3000";
const adminUsername = process.env.TEST_ADMIN_USERNAME || "admin";
const adminPassword = process.env.TEST_ADMIN_PASSWORD || "admin123";
const employeePassword = process.env.TEST_EMPLOYEE_PASSWORD || "123456";
const browser = await chromium.launch({ headless: true });
const adminContext = await browser.newContext();
const pendingNames = new Map();
let originalPeople = [];
let changedUsername = null;

async function apiPost(context, payload, expectedStatus = 200) {
  const response = await context.request.post(`${baseUrl}/api/app`, { data: payload });
  const body = await response.json();
  assert.equal(response.status(), expectedStatus, `${payload.action}: ${JSON.stringify(body)}`);
  return body;
}

async function dashboard(context) {
  const response = await context.request.get(`${baseUrl}/api/app`);
  assert.equal(response.status(), 200);
  return response.json();
}

async function login(page, username, password, responsePage = page) {
  await page.getByPlaceholder("Ваш логин").fill(username);
  await page.getByPlaceholder("Введите пароль").fill(password);
  const responsePromise = responsePage.waitForResponse(response => response.url().endsWith("/api/app") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Войти в кабинет" }).click();
  const response = await responsePromise;
  assert.equal(response.status(), 200, await response.text());
  await page.locator(".app-shell").waitFor();
}

async function openTeam(page, width) {
  if (width < 900) await page.locator(".menu-toggle").click();
  await page.locator(".sidebar-nav").getByRole("button", { name: "Сотрудники", exact: true }).click();
  await page.locator(".employee-card").first().waitFor();
}

async function renameByVisibleButton(page, employeeId, name) {
  const card = page.locator(`.employee-card[data-employee-id="${employeeId}"]`);
  await card.getByRole("button", { name: "Изменить имя", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Изменить имя сотрудника", exact: true });
  await dialog.getByLabel("Имя сотрудника", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Сохранить имя", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await card.locator("h3").textContent(), name);
}

async function logoutAndVerify(page, context) {
  const button = page.locator(".topbar").getByRole("button", { name: "Выйти из аккаунта", exact: true });
  const rect = await button.boundingBox();
  const viewport = page.viewportSize();
  assert(rect && rect.y >= 0 && rect.y + rect.height <= viewport.height, "Кнопка выхода должна быть доступна без прокрутки меню");
  await button.click();
  await page.getByPlaceholder("Ваш логин").waitFor();
  assert.equal((await dashboard(context)).authenticated, false);
  assert.equal((await context.cookies(baseUrl)).some(cookie => cookie.name.startsWith("payroll_session")), false);
  await page.reload();
  await page.getByPlaceholder("Ваш логин").waitFor();
  assert.equal((await dashboard(context)).authenticated, false);
}

try {
  const initial = await apiPost(adminContext, { action: "login", username: adminUsername, password: adminPassword });
  originalPeople = initial.data.employees;
  assert(originalPeople.length > 0, "Нужен хотя бы один сотрудник для проверки");
  const employee = originalPeople[0];

  for (const viewport of [{ width: 1366, height: 640 }, { width: 390, height: 640 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(15000);
    try {
      await page.goto(baseUrl);
      await login(page, adminUsername, adminPassword);
      await openTeam(page, viewport.width);
      const newName = `Тест имени ${viewport.width}`;
      pendingNames.set(employee.id, newName);
      await renameByVisibleButton(page, employee.id, newName);
      let data = (await dashboard(context)).data;
      const renamed = data.employees.find(person => person.id === employee.id);
      assert.equal(renamed.name, newName);
      assert.equal(renamed.username, employee.username);
      assert.equal(renamed.baseCents, employee.baseCents);
      assert.equal(renamed.commissionBps, employee.commissionBps);
      assert.deepEqual(data.employees.map(person => person.id), originalPeople.map(person => person.id));

      await page.reload();
      await openTeam(page, viewport.width);
      assert.equal(await page.locator(`.employee-card[data-employee-id="${employee.id}"] h3`).textContent(), newName);
      console.log(`PASS ${viewport.width}x${viewport.height}: имя сохранено и осталось после перезагрузки`);
      await renameByVisibleButton(page, employee.id, employee.name);
      pendingNames.delete(employee.id);

      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await logoutAndVerify(page, context);
      const unauthenticated = await context.request.post(`${baseUrl}/api/app`, { data: { action: "renameEmployee", id: employee.id, name: "Недопустимо" } });
      assert.equal(unauthenticated.status(), 401);
      console.log(`PASS ${viewport.width}x${viewport.height}: выход удаляет сессию и сохраняется после перезагрузки`);

      await login(page, employee.username, employeePassword);
      assert.equal((await dashboard(context)).data.user.id, employee.id);
      assert.equal(await page.locator(".sidebar-nav").getByRole("button", { name: "Сотрудники", exact: true }).count(), 0);
      await apiPost(context, { action: "renameEmployee", id: employee.id, name: "Недопустимо" }, 403);
      await logoutAndVerify(page, context);
      assert.deepEqual(errors, []);
      console.log(`PASS ${viewport.width}x${viewport.height}: смена пользователя и ограничения роли сотрудника`);
    } finally { await context.close(); }
  }

  const embeddedContext = await browser.newContext({ viewport: { width: 1366, height: 740 } });
  try {
    const page = await embeddedContext.newPage();
    page.setDefaultTimeout(15000);
    await embeddedContext.route("https://preview-container.test/", route => route.fulfill({
      contentType: "text/html",
      body: `<html><body style="margin:0"><iframe src="${baseUrl}" style="width:100vw;height:100vh;border:0"></iframe></body></html>`,
    }));
    await page.goto("https://preview-container.test/");
    const embedded = page.frames().find(frame => frame.url().startsWith(baseUrl));
    assert(embedded, "Приложение должно загрузиться во встроенном окне");
    await login(embedded, adminUsername, adminPassword, page);
    const readEmbeddedSession = () => embedded.evaluate(async () => (await fetch("/api/app", { cache: "no-store", credentials: "same-origin" })).json());
    assert.equal((await readEmbeddedSession()).authenticated, true, "Сессия должна сохраняться внутри iframe");
    await openTeam(embedded, 1366);
    const newName = "Проверка встроенного окна";
    pendingNames.set(employee.id, newName);
    await renameByVisibleButton(embedded, employee.id, newName);
    assert.equal((await readEmbeddedSession()).data.employees.find(person => person.id === employee.id).name, newName);
    await embedded.goto(baseUrl);
    await embedded.locator(".app-shell").waitFor();
    await openTeam(embedded, 1366);
    assert.equal(await embedded.locator(`.employee-card[data-employee-id="${employee.id}"] h3`).textContent(), newName);
    await renameByVisibleButton(embedded, employee.id, employee.name);
    pendingNames.delete(employee.id);
    await embedded.locator(".topbar").getByRole("button", { name: "Выйти из аккаунта", exact: true }).click();
    await embedded.getByPlaceholder("Ваш логин").waitFor();
    assert.equal((await readEmbeddedSession()).authenticated, false);
    await embedded.goto(baseUrl);
    await embedded.getByPlaceholder("Ваш логин").waitFor();
    assert.equal((await readEmbeddedSession()).authenticated, false);
    await login(embedded, employee.username, employeePassword, page);
    assert.equal((await readEmbeddedSession()).data.user.id, employee.id);
    await embedded.locator(".topbar").getByRole("button", { name: "Выйти из аккаунта", exact: true }).click();
    await embedded.getByPlaceholder("Ваш логин").waitFor();
    assert.equal((await readEmbeddedSession()).authenticated, false);
    console.log("PASS iframe: вход, сохранение имени, перезагрузка, выход и смена пользователя");
  } finally { await embeddedContext.close(); }

  const temporaryUsername = `check_${Date.now().toString(36)}`;
  changedUsername = { ...employee, temporaryUsername };
  await apiPost(adminContext, {
    action: "updateEmployee", id: employee.id, name: employee.name, username: temporaryUsername,
    useCustom: employee.baseCents !== null || employee.commissionBps !== null,
    baseCents: employee.baseCents, commissionBps: employee.commissionBps,
  });
  const afterLoginChange = (await dashboard(adminContext)).data;
  assert.deepEqual(afterLoginChange.employees.map(person => person.id), originalPeople.map(person => person.id));
  assert.equal(afterLoginChange.employees.find(person => person.id === employee.id).username, temporaryUsername);
  console.log("PASS: смена логина не создаёт старый аккаунт заново");
} finally {
  for (const [employeeId, temporaryName] of pendingNames) {
    const current = (await dashboard(adminContext)).data?.employees?.find(person => person.id === employeeId);
    const original = originalPeople.find(person => person.id === employeeId);
    if (current?.name === temporaryName && original) await apiPost(adminContext, { action: "renameEmployee", id: employeeId, name: original.name });
  }
  if (changedUsername) {
    const current = (await dashboard(adminContext)).data?.employees?.find(person => person.id === changedUsername.id);
    if (current?.username === changedUsername.temporaryUsername) await apiPost(adminContext, {
      action: "updateEmployee", id: changedUsername.id, name: current.name, username: changedUsername.username,
      useCustom: changedUsername.baseCents !== null || changedUsername.commissionBps !== null,
      baseCents: changedUsername.baseCents, commissionBps: changedUsername.commissionBps,
    });
  }
  await adminContext.close();
  await browser.close();
}
