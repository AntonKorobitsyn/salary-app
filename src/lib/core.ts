import { db } from "@/db";
import { users, authSessions, settings, shifts, sales, payouts } from "@/db/schema";
import { and, eq, gt, lt, inArray, isNull, desc, sql } from "drizzle-orm";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const cookieName = "payroll_session_v3";
export const sessionLifetimeSeconds = 30 * 24 * 60 * 60;
const validSessionToken = (token: unknown): token is string => typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
const hashSessionToken = (token: string) => createHash("sha256").update(token).digest("hex");
const publicUserFields = { id: users.id, name: users.name, username: users.username, role: users.role, baseCents: users.baseCents, commissionBps: users.commissionBps };

export type DashboardUser = { id: number; name: string; username: string; role: string; baseCents: number | null; commissionBps: number | null };
export function effectiveRates(user: Pick<DashboardUser, "baseCents" | "commissionBps"> | null | undefined, config: { baseCents: number; commissionBps: number }) {
  return { baseCents: user?.baseCents ?? config.baseCents, commissionBps: user?.commissionBps ?? config.commissionBps };
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function verifyPassword(password: string, stored: string) {
  try {
    const [salt, hash] = stored.split(":");
    if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hash)) return false;
    const expected = Buffer.from(hash, "hex");
    const actual = scryptSync(password, salt, expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch { return false; }
}

export async function createSession(userId: number) {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + sessionLifetimeSeconds * 1000);
  await db.delete(authSessions).where(lt(authSessions.expiresAt, new Date()));
  await db.insert(authSessions).values({ tokenHash: hashSessionToken(token), userId, expiresAt });
  return { token, expiresAt };
}

export async function getSessionToken(request?: Request, bodyToken?: unknown) {
  // The request body is a fallback for embedded browsers or proxies that
  // remove cookies and Authorization headers. Every token is still checked
  // against the hashed, revocable server-side session below.
  if (validSessionToken(bodyToken)) return bodyToken;
  const alternateHeader = request?.headers.get("x-smena-session");
  if (validSessionToken(alternateHeader)) return alternateHeader;
  const authorization = request?.headers.get("authorization");
  if (authorization) {
    const match = /^Bearer ([a-f0-9]{64})$/i.exec(authorization);
    if (match && validSessionToken(match[1])) return match[1];
  }
  const token = (await cookies()).get(cookieName)?.value;
  return validSessionToken(token) ? token : null;
}

export async function currentUser(request?: Request, bodyToken?: unknown): Promise<DashboardUser | null> {
  const token = await getSessionToken(request, bodyToken);
  if (!token) return null;
  const [user] = await db.select(publicUserFields).from(authSessions)
    .innerJoin(users, eq(authSessions.userId, users.id))
    .where(and(eq(authSessions.tokenHash, hashSessionToken(token)), gt(authSessions.expiresAt, new Date())))
    .limit(1);
  return user || null;
}

export async function revokeSession(request?: Request, bodyToken?: unknown) {
  const token = await getSessionToken(request, bodyToken);
  const cookieToken = (await cookies()).get(cookieName)?.value;
  const tokens = [token, cookieToken].filter(validSessionToken);
  if (!tokens.length) return;
  await db.delete(authSessions).where(inArray(authSessions.tokenHash, [...new Set(tokens.map(hashSessionToken))]));
}

export async function ensureSeed() {
  await db.insert(settings).values({ id: 1, baseCents: 70000, commissionBps: 1000 }).onConflictDoNothing();
  const [existingUser] = await db.select({ id: users.id }).from(users).limit(1);
  if (existingUser) return;
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(748291, 1)`);
    const [alreadyInitialized] = await tx.select({ id: users.id }).from(users).limit(1);
    if (alreadyInitialized) return;
    const initial = [
      { username: "admin", name: "Администратор", role: "admin", password: process.env.INITIAL_ADMIN_PASSWORD || "admin123" },
      { username: "anton", name: "Антон", role: "employee", password: "123456" },
      { username: "maksim", name: "Максим", role: "employee", password: "123456" },
    ];
    for (const item of initial) {
      await tx.insert(users).values({ username: item.username, name: item.name, role: item.role, passwordHash: hashPassword(item.password) });
    }
  });
}

export function commission(sale: { revenueCents: number; costCents: number; commissionBps: number }) {
  return Math.round(Math.max(0, sale.revenueCents - sale.costCents) * sale.commissionBps / 10000);
}
export async function getDashboard(user: DashboardUser) {
  const [config] = await db.select().from(settings).where(eq(settings.id, 1));
  const people = await db.select(publicUserFields).from(users).orderBy(users.id);
  const visibleIds = user.role === "admin" ? people.filter(person => person.role === "employee").map(person => person.id) : [user.id];
  const allShifts = await db.select().from(shifts).orderBy(desc(shifts.workDate), desc(shifts.id));
  const allSales = await db.select().from(sales).orderBy(desc(sales.workDate), desc(sales.createdAt));
  const allPayouts = await db.select().from(payouts).orderBy(desc(payouts.paidAt));
  return {
    user: people.find(person => person.id === user.id) || { id: user.id, name: user.name, username: user.username, role: user.role, baseCents: user.baseCents, commissionBps: user.commissionBps }, settings: config,
    employees: people.filter(person => person.role === "employee"),
    users: user.role === "admin" ? people : [],
    shifts: allShifts.filter(shift => visibleIds.includes(shift.employeeId)),
    sales: allSales.filter(sale => visibleIds.includes(sale.employeeId)),
    payouts: allPayouts.filter(payout => visibleIds.includes(payout.employeeId)),
  };
}
export async function activeEmployeeData(employeeId: number) {
  const [activeShifts, activeSales] = await Promise.all([
    db.select().from(shifts).where(and(eq(shifts.employeeId, employeeId), isNull(shifts.payoutId))),
    db.select().from(sales).where(and(eq(sales.employeeId, employeeId), isNull(sales.payoutId))),
  ]);
  return { activeShifts, activeSales };
}
