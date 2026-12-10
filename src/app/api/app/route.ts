import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users, settings, shifts, sales, payouts, expenses, companyExpenses, saleCosts } from "@/db/schema";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { commission, cookieName, createSession, currentUser, effectiveRates, ensureSeed, getDashboard, getSessionToken, hashPassword, revokeSession, sessionLifetimeSeconds, verifyPassword } from "@/lib/core";

export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "private, no-store, max-age=0" };
const fail = (message: string, status = 400) => NextResponse.json({ error: message }, { status, headers: privateHeaders });
const validDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const validMoney = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1000000000;
const validRate = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10000;
const validUsername = (v: string) => /^[a-z0-9_-]{3,30}$/.test(v);
const parseIntId = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v > 0 ? v : Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0;

// Расходы компании: администратор видит все записи,
// сотрудник — только добавленные им самим.
async function companyExpenseRowsFor(user: { id: number; role: string }) {
  return user.role === "admin"
    ? db.select().from(companyExpenses).orderBy(desc(companyExpenses.createdAt))
    : db.select().from(companyExpenses).where(eq(companyExpenses.employeeId, user.id)).orderBy(desc(companyExpenses.createdAt));
}

// Детализированная себестоимость: только для продаж, видимых пользователю.
async function saleCostRowsFor(saleIds: number[]) {
  return saleIds.length
    ? db.select().from(saleCosts).where(inArray(saleCosts.saleId, saleIds))
    : [];
}

// Разбор списка затрат на ремонт/запчасти из тела запроса.
function parseCostItems(raw: unknown): { title: string; amountCents: number }[] {
  if (!Array.isArray(raw)) return [];
  const items: { title: string; amountCents: number }[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const title = typeof entry.title === "string" ? entry.title.trim().slice(0, 200) : "";
    const amountCents = typeof entry.amountCents === "number" && validMoney(entry.amountCents) ? entry.amountCents : 0;
    if (title || amountCents > 0) items.push({ title: title || "Без названия", amountCents });
  }
  return items;
}

// Права доступа к расходам: администратор видит все записи,
// сотрудник — только свои. Фильтр на сервере, а не только в интерфейсе.
async function expenseRowsFor(user: { id: number; role: string }) {
  return user.role === "admin"
    ? db.select().from(expenses).orderBy(desc(expenses.createdAt))
    : db.select().from(expenses).where(eq(expenses.employeeId, user.id)).orderBy(desc(expenses.createdAt));
}

// Дополняем дашборд списком расходов, расходов компании и детализацией
// себестоимости, не меняя lib/core.
async function dashboardWithExpenses(user: Awaited<ReturnType<typeof currentUser>> & object) {
  const dashboard = await getDashboard(user as never);
  const rows = await expenseRowsFor(user);
  const companyRows = await companyExpenseRowsFor(user);
  // Себестоимость отдаём только для видимых пользователю продаж.
  const saleIds = ((dashboard as unknown as { sales?: { id: number }[] }).sales ?? []).map(sale => sale.id);
  const costRows = await saleCostRowsFor(saleIds);
  // В архиве сумма расходов вычисляется из totalCents, поэтому сотруднику
  // не отдаём чужие выплаты даже если getDashboard вернул их целиком.
  const payouts = (dashboard as unknown as { payouts?: { employeeId: number }[] }).payouts ?? [];
  return {
    ...dashboard,
    payouts: user.role === "admin" ? payouts : payouts.filter(payout => payout.employeeId === user.id),
    expenses: rows,
    companyExpenses: companyRows,
    saleCosts: costRows,
  };
}

function sessionCookieOptions(request: NextRequest) {
  const forwardedProtocol = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const secure = request.nextUrl.protocol === "https:" || forwardedProtocol === "https" || request.headers.get("origin")?.startsWith("https://") === true;
  // SameSite=None + Secure нужно для работы через туннели (Cloudflare, ngrok).
  // partitioned убран — он мешает курам передаваться между вкладками при доступе через туннель.
  return { httpOnly: true, secure, sameSite: secure ? ("none" as const) : ("lax" as const), path: "/" };
}

function writeSessionCookie(response: NextResponse, request: NextRequest, value: string, maxAge: number) {
  const options = sessionCookieOptions(request);
  response.cookies.set(cookieName, value, { ...options, maxAge, ...(maxAge === 0 ? { expires: new Date(0) } : {}) });
  response.cookies.set("payroll_session", "", { ...options, sameSite: "lax" as const, maxAge: 0, expires: new Date(0) });
  response.cookies.set("payroll_session_v2", "", { ...options, maxAge: 0, expires: new Date(0) });
}

export async function GET(request: NextRequest) {
  try {
    await ensureSeed();
    const user = await currentUser(request);
    if (!user) return NextResponse.json({ authenticated: false }, { headers: privateHeaders });
    return NextResponse.json({ authenticated: true, sessionToken: await getSessionToken(request), data: await dashboardWithExpenses(user) }, { headers: privateHeaders });
  } catch (error) { console.error(error); return fail("Не удалось загрузить данные. Попробуйте ещё раз.", 500); }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    // Разрешаем запросы с того же источника и через туннели (x-forwarded-host).
    const requestHost = request.headers.get("host");
    const forwardedHost = request.headers.get("x-forwarded-host");
    const nextUrlHost = request.nextUrl.host;
    const allowedHosts = [requestHost, forwardedHost, nextUrlHost].filter(Boolean).flatMap(value => String(value).split(",").map(host => host.trim()));
    if (origin && !allowedHosts.includes(new URL(origin).host)) {
      // Дополнительная проверка: Cloudflare может не передавать x-forwarded-host,
      // но передаёт origin с тем же хостом, что и host запроса — пропускаем.
      const originHost = new URL(origin).host;
      const isTunnel = forwardedHost && originHost === forwardedHost;
      if (!isTunnel) return fail("Недопустимый запрос. Обновите страницу и попробуйте снова.", 403);
    }
    const body = await request.json();
    const action = String(body.action || "");

    if (action === "login") {
      await ensureSeed();
      const [account] = await db.select().from(users).where(eq(users.username, String(body.username || "").trim().toLowerCase())).limit(1);
      if (!account || !verifyPassword(String(body.password || ""), account.passwordHash)) return fail("Неверный логин или пароль", 401);
      await revokeSession(request, body.__session);
      const session = await createSession(account.id);
      const response = NextResponse.json({ ok: true, authenticated: true, sessionToken: session.token, data: await dashboardWithExpenses(account) }, { headers: privateHeaders });
      writeSessionCookie(response, request, session.token, sessionLifetimeSeconds);
      return response;
    }
    if (action === "logout") {
      await revokeSession(request, body.__session);
      const response = NextResponse.json({ ok: true, authenticated: false }, { headers: privateHeaders });
      writeSessionCookie(response, request, "", 0);
      return response;
    }

    const user = await currentUser(request, body.__session);
    if (!user) return fail("Войдите в аккаунт", 401);
    if (action === "session") {
      return NextResponse.json({ ok: true, authenticated: true, data: await dashboardWithExpenses(user) }, { headers: privateHeaders });
    }
    const isAdmin = user.role === "admin";
    const requestedEmployeeId = isAdmin && Number.isInteger(Number(body.employeeId)) ? Number(body.employeeId) : user.id;
    const [selectedEmployee] = await db.select({ id: users.id, name: users.name, username: users.username, role: users.role, baseCents: users.baseCents, commissionBps: users.commissionBps }).from(users).where(eq(users.id, requestedEmployeeId)).limit(1);
    const validEmployee = selectedEmployee?.role === "employee";

    if (action === "renameEmployee") {
      if (!isAdmin) return fail("Только администратор может менять имена сотрудников", 403);
      const id = parseIntId(body.id);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!id) return fail("Выберите сотрудника");
      if (!name || name.length > 100) return fail("Введите имя сотрудника от 1 до 100 символов");
      const [changed] = await db.update(users).set({ name }).where(and(eq(users.id, id), eq(users.role, "employee"))).returning({ id: users.id, name: users.name });
      if (!changed) return fail("Сотрудник не найден", 404);
      // Older open tabs expect data.employees; a dashboard refresh failure
      // must not turn an already committed rename into a false save error.
      let updatedDashboard: Awaited<ReturnType<typeof getDashboard>> | undefined;
      try { updatedDashboard = await getDashboard(user); } catch (error) { console.error("Не удалось обновить кабинет после изменения имени", error); }
      const expenseRows = await expenseRowsFor(user);
      const companyRows = await companyExpenseRowsFor(user);
      const renameSaleIds = ((updatedDashboard as unknown as { sales?: { id: number }[] } | undefined)?.sales ?? []).map(sale => sale.id);
      const renameCostRows = await saleCostRowsFor(renameSaleIds);
      return NextResponse.json({ ok: true, employee: changed, data: { ...(updatedDashboard ?? { employees: [changed] }), expenses: expenseRows, companyExpenses: companyRows, saleCosts: renameCostRows } }, { headers: privateHeaders });
    } else if (action === "addSale") {
      const costItems = parseCostItems(body.costItems);
      const saleCostCents = costItems.length ? costItems.reduce((n, item) => n + item.amountCents, 0) : (validMoney(body.costCents) ? body.costCents : 0);
      if (!validEmployee || !validDate(body.workDate) || typeof body.service !== "string" || !body.service.trim() || body.service.trim().length > 200 || !validMoney(body.revenueCents) || !validMoney(saleCostCents)) return fail("Проверьте данные продажи");
      const [config] = await db.select().from(settings).where(eq(settings.id, 1));
      const rates = effectiveRates(selectedEmployee, config);
      await db.transaction(async tx => {
        await tx.insert(shifts).values({ employeeId: requestedEmployeeId, workDate: body.workDate, baseCents: rates.baseCents }).onConflictDoNothing();
        const [shift] = await tx.select().from(shifts).where(and(eq(shifts.employeeId, requestedEmployeeId), eq(shifts.workDate, body.workDate))).limit(1);
        if (shift?.payoutId) throw new Error("Этот день уже оплачен и находится в архиве");
        // Любой авторизованный пользователь может задать индивидуальный процент
        // для конкретной продажи; если процент не передан — берётся его стандартная ставка.
        const [sale] = await tx.insert(sales).values({ employeeId: requestedEmployeeId, workDate: body.workDate, service: body.service.trim(), revenueCents: body.revenueCents, costCents: saleCostCents, commissionBps: validRate(body.commissionBps) ? body.commissionBps : rates.commissionBps }).returning();
        // Детализированная себестоимость: вставляем строки затрат.
        if (costItems.length) await tx.insert(saleCosts).values(costItems.map(item => ({ saleId: sale.id, title: item.title, amountCents: item.amountCents })));
      });
    } else if (action === "addExpense") {
      if (!validEmployee || !validDate(body.workDate) || typeof body.description !== "string" || !body.description.trim() || body.description.trim().length > 200 || !validMoney(body.amountCents)) return fail("Проверьте данные расхода");
      await db.transaction(async tx => {
        const [config] = await tx.select().from(settings).where(eq(settings.id, 1));
        const rates = effectiveRates(selectedEmployee, config);
        await tx.insert(shifts).values({ employeeId: requestedEmployeeId, workDate: body.workDate, baseCents: rates.baseCents }).onConflictDoNothing();
        const [shift] = await tx.select().from(shifts).where(and(eq(shifts.employeeId, requestedEmployeeId), eq(shifts.workDate, body.workDate))).limit(1);
        if (shift?.payoutId) throw new Error("Этот день уже оплачен и находится в архиве");
        await tx.insert(expenses).values({ employeeId: requestedEmployeeId, workDate: body.workDate, description: body.description.trim(), amountCents: body.amountCents });
      });
    } else if (action === "updateExpense") {
      if (!isAdmin) return fail("Только администратор может менять уже добавленные расходы", 403);
      const id = parseIntId(body.id);
      if (!id || !validDate(body.workDate) || typeof body.description !== "string" || !body.description.trim() || body.description.trim().length > 200 || !validMoney(body.amountCents)) return fail("Проверьте данные расхода");
      const [record] = await db.select().from(expenses).where(eq(expenses.id, id)).limit(1);
      if (!record || record.payoutId) return fail("Нельзя изменить расход из архива", 403);
      await db.update(expenses).set({ workDate: body.workDate, description: body.description.trim(), amountCents: body.amountCents }).where(eq(expenses.id, id));
    } else if (action === "deleteExpense") {
      const id = parseIntId(body.id);
      const [record] = await db.select().from(expenses).where(eq(expenses.id, id)).limit(1);
      if (!record || record.payoutId || (!isAdmin && record.employeeId !== user.id)) return fail("Нельзя удалить этот расход", 403);
      await db.delete(expenses).where(eq(expenses.id, id));
    } else if (action === "addCompanyExpense") {
      // Расход компании: 0% к выплате. Любой сотрудник может внести.
      if (!validEmployee || !validDate(body.workDate) || typeof body.description !== "string" || !body.description.trim() || body.description.trim().length > 200 || !validMoney(body.amountCents)) return fail("Проверьте данные расхода компании");
      await db.insert(companyExpenses).values({ employeeId: requestedEmployeeId, workDate: body.workDate, description: body.description.trim(), amountCents: body.amountCents });
    } else if (action === "updateCompanyExpense") {
      const id = parseIntId(body.id);
      if (!id || !validDate(body.workDate) || typeof body.description !== "string" || !body.description.trim() || body.description.trim().length > 200 || !validMoney(body.amountCents)) return fail("Проверьте данные расхода компании");
      const [record] = await db.select().from(companyExpenses).where(eq(companyExpenses.id, id)).limit(1);
      if (!record || (!isAdmin && record.employeeId !== user.id)) return fail("Нельзя изменить этот расход компании", 403);
      await db.update(companyExpenses).set({ workDate: body.workDate, description: body.description.trim(), amountCents: body.amountCents }).where(eq(companyExpenses.id, id));
    } else if (action === "deleteCompanyExpense") {
      const id = parseIntId(body.id);
      const [record] = await db.select().from(companyExpenses).where(eq(companyExpenses.id, id)).limit(1);
      if (!record || (!isAdmin && record.employeeId !== user.id)) return fail("Нельзя удалить этот расход компании", 403);
      await db.delete(companyExpenses).where(eq(companyExpenses.id, id));
    } else if (action === "addShift") {
      if (!validEmployee || !validDate(body.workDate)) return fail("Укажите корректную дату");
      const [config] = await db.select().from(settings).where(eq(settings.id, 1));
      const rates = effectiveRates(selectedEmployee, config);
      const inserted = await db.insert(shifts).values({ employeeId: requestedEmployeeId, workDate: body.workDate, baseCents: rates.baseCents }).onConflictDoNothing().returning();
      if (!inserted.length) return fail("Смена на эту дату уже добавлена или оплачена");
    } else if (action === "updateSale") {
      // Администратор может менять любую продажу, сотрудник — только свою.
      const id = parseIntId(body.id);
      const costItems = parseCostItems(body.costItems);
      const saleCostCents = costItems.length ? costItems.reduce((n, item) => n + item.amountCents, 0) : (validMoney(body.costCents) ? body.costCents : 0);
      if (!id || !validDate(body.workDate) || typeof body.service !== "string" || !body.service.trim() || body.service.trim().length > 200 || !validMoney(body.revenueCents) || !validMoney(saleCostCents) || !validRate(body.commissionBps)) return fail("Проверьте данные продажи и процент");
      const [record] = await db.select().from(sales).where(eq(sales.id, id)).limit(1);
      if (!record || record.payoutId) return fail("Нельзя изменить продажу из архива", 403);
      if (!isAdmin && record.employeeId !== user.id) return fail("Нельзя изменить чужую продажу", 403);
      await db.transaction(async tx => {
        await tx.update(sales).set({ workDate: body.workDate, service: body.service.trim(), revenueCents: body.revenueCents, costCents: saleCostCents, commissionBps: body.commissionBps }).where(eq(sales.id, id));
        // Заменяем детализированную себестоимость: удаляем старые строки, вставляем новые.
        await tx.delete(saleCosts).where(eq(saleCosts.saleId, id));
        if (costItems.length) await tx.insert(saleCosts).values(costItems.map(item => ({ saleId: id, title: item.title, amountCents: item.amountCents })));
      });
    } else if (action === "updateShift") {
      if (!isAdmin) return fail("Только администратор может менять условия уже добавленных смен", 403);
      const id = parseIntId(body.id);
      if (!id || !validMoney(body.baseCents)) return fail("Проверьте фиксированную ставку");
      const [record] = await db.select().from(shifts).where(eq(shifts.id, id)).limit(1);
      if (!record || record.payoutId) return fail("Нельзя изменить смену из архива", 403);
      await db.update(shifts).set({ baseCents: body.baseCents }).where(eq(shifts.id, id));
    } else if (action === "deleteSale") {
      const id = parseIntId(body.id);
      const [record] = await db.select().from(sales).where(eq(sales.id, id)).limit(1);
      if (!record || record.payoutId || (!isAdmin && record.employeeId !== user.id)) return fail("Нельзя удалить эту продажу", 403);
      await db.delete(sales).where(eq(sales.id, id));
    } else if (action === "deleteShift") {
      const id = parseIntId(body.id);
      const [record] = await db.select().from(shifts).where(eq(shifts.id, id)).limit(1);
      if (!record || record.payoutId || (!isAdmin && record.employeeId !== user.id)) return fail("Нельзя удалить эту смену", 403);
      const [sale] = await db.select({ id: sales.id }).from(sales).where(and(eq(sales.employeeId, record.employeeId), eq(sales.workDate, record.workDate))).limit(1);
      if (sale) return fail("Сначала удалите продажи за этот день");
      const [expense] = await db.select({ id: expenses.id }).from(expenses).where(and(eq(expenses.employeeId, record.employeeId), eq(expenses.workDate, record.workDate))).limit(1);
      if (expense) return fail("Сначала удалите расходы за этот день");
      await db.delete(shifts).where(eq(shifts.id, id));
    } else if (action === "updateSettings") {
      if (!isAdmin) return fail("Только администратор может изменить условия оплаты", 403);
      if (!validMoney(body.baseCents) || !validRate(body.commissionBps)) return fail("Проверьте значения ставок");
      await db.update(settings).set({ baseCents: body.baseCents, commissionBps: body.commissionBps }).where(eq(settings.id, 1));
    } else if (action === "archive") {
      if (!isAdmin) return fail("Только администратор может оформить выплату", 403);
      if (!validEmployee) return fail("Выберите сотрудника");
      await db.transaction(async tx => {
        await tx.execute(sql`select id from users where id = ${requestedEmployeeId} for update`);
        const activeShifts = await tx.select().from(shifts).where(and(eq(shifts.employeeId, requestedEmployeeId), isNull(shifts.payoutId)));
        const activeSales = await tx.select().from(sales).where(and(eq(sales.employeeId, requestedEmployeeId), isNull(sales.payoutId)));
        const activeExpenses = await tx.select().from(expenses).where(and(eq(expenses.employeeId, requestedEmployeeId), isNull(expenses.payoutId)));
        if (!activeShifts.length && !activeSales.length && !activeExpenses.length) throw new Error("Нет начислений для выплаты");
        const baseCents = activeShifts.reduce((n, s) => n + s.baseCents, 0);
        const commissionCents = activeSales.reduce((n, s) => n + commission(s), 0);
        const expenseCents = activeExpenses.reduce((n, e) => n + e.amountCents, 0); // 100% расхода — к выплате
        // totalCents включает расходы; base/commission хранятся отдельно,
        // поэтому расход в архиве вычисляется как total - base - commission (без изменения таблицы payouts).
        const [payout] = await tx.insert(payouts).values({ employeeId: requestedEmployeeId, baseCents, commissionCents, totalCents: baseCents + commissionCents + expenseCents, shiftCount: activeShifts.length, saleCount: activeSales.length }).returning();
        await tx.update(shifts).set({ payoutId: payout.id }).where(and(eq(shifts.employeeId, requestedEmployeeId), isNull(shifts.payoutId)));
        await tx.update(sales).set({ payoutId: payout.id }).where(and(eq(sales.employeeId, requestedEmployeeId), isNull(sales.payoutId)));
        await tx.update(expenses).set({ payoutId: payout.id }).where(and(eq(expenses.employeeId, requestedEmployeeId), isNull(expenses.payoutId)));
      });
    } else if (action === "addEmployee" || action === "updateEmployee") {
      if (!isAdmin) return fail("Недостаточно прав", 403);
      const username = String(body.username || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      const useCustom = Boolean(body.useCustom);
      const customBase = useCustom && body.baseCents !== null ? Number(body.baseCents) : null;
      const customRate = useCustom && body.commissionBps !== null ? Number(body.commissionBps) : null;
      if (!name || name.length > 100) return fail("Введите имя сотрудника от 1 до 100 символов");
      if (!validUsername(username)) return fail("Логин: 3–30 символов латиницей, цифры, дефис или подчёркивание");
      if (useCustom && ((customBase === null && customRate === null) || (customBase !== null && !validMoney(customBase)) || (customRate !== null && !validRate(customRate)))) return fail("Проверьте индивидуальные условия сотрудника");
      const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
      if (action === "addEmployee") {
        if (existing) return fail("Такой логин уже занят");
        const password = String(body.password || "");
        if (password.length < 6) return fail("Пароль должен быть минимум 6 символов");
        await db.insert(users).values({ username, name, role: "employee", passwordHash: hashPassword(password), baseCents: customBase, commissionBps: customRate });
      } else {
        const id = parseIntId(body.id);
        if (!id) return fail("Выберите сотрудника");
        if (existing && existing.id !== id) return fail("Такой логин уже занят");
        const changed = await db.update(users).set({ username, name, baseCents: customBase, commissionBps: customRate }).where(and(eq(users.id, id), eq(users.role, "employee"))).returning({ id: users.id });
        if (!changed.length) return fail("Сотрудник не найден", 404);
      }
    } else if (action === "changePassword") {
      const targetId = isAdmin && parseIntId(body.userId) ? parseIntId(body.userId) : user.id;
      const password = String(body.password || "");
      if (password.length < 6 || password.length > 128) return fail("Пароль должен содержать от 6 до 128 символов");
      if (!isAdmin && targetId !== user.id) return fail("Недостаточно прав", 403);
      await db.update(users).set({ passwordHash: hashPassword(password) }).where(eq(users.id, targetId));
    } else return fail("Неизвестное действие");
    return NextResponse.json({ ok: true, data: await dashboardWithExpenses(user) }, { headers: privateHeaders });
  } catch (error) {
    console.error(error);
    const message = error instanceof Error && ["Этот день уже оплачен и находится в архиве", "Нет начислений для выплаты"].includes(error.message) ? error.message : "Не удалось сохранить изменения";
    return fail(message, 400);
  }
}
