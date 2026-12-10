import { chromium } from "playwright";

const url = process.env.APP_URL || "http://127.0.0.1:3000";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
page.on("console", message => { if (message.type() === "error") errors.push(`console: ${message.text()}`); });
page.on("requestfailed", request => errors.push(`request: ${request.url()} ${request.failure()?.errorText}`));
page.on("response", response => { if (response.url().includes("/api/app")) console.log("API", response.request().method(), response.status()); });
await page.goto(url, { waitUntil: "networkidle" });
await page.getByPlaceholder("Ваш логин").fill("admin");
await page.getByPlaceholder("Введите пароль").fill("admin123");
await page.getByRole("button", { name: "Войти в кабинет" }).click();
try {
  await page.getByText("Добрый день, Администратор!", { exact: false }).waitFor({ timeout: 15000 });
  console.log("LOGIN_OK", await page.locator("h1").first().textContent());
} catch {
  console.log("LOGIN_FAILED", (await page.locator("body").innerText()).slice(0, 1500));
}
console.log("ERRORS", errors);
await browser.close();
if (errors.length) process.exitCode = 1;
