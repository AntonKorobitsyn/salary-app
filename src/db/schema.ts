import { pgTable, serial, varchar, integer, timestamp, date, text, uniqueIndex } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: varchar("username", { length: 60 }).notNull().unique(),
  name: varchar("name", { length: 100 }).notNull(),
  role: varchar("role", { length: 20 }).notNull().default("employee"),
  passwordHash: text("password_hash").notNull(),
  baseCents: integer("base_cents"),
  commissionBps: integer("commission_bps"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const authSessions = pgTable("auth_sessions", {
  tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const settings = pgTable("settings", {
  id: integer("id").primaryKey(),
  baseCents: integer("base_cents").notNull().default(70000),
  commissionBps: integer("commission_bps").notNull().default(1000),
});

export const payouts = pgTable("payouts", {
  id: serial("id").primaryKey(),
  employeeId: integer("employee_id").notNull().references(() => users.id),
  baseCents: integer("base_cents").notNull(),
  commissionCents: integer("commission_cents").notNull(),
  totalCents: integer("total_cents").notNull(),
  shiftCount: integer("shift_count").notNull(),
  saleCount: integer("sale_count").notNull(),
  paidAt: timestamp("paid_at").defaultNow().notNull(),
});

export const shifts = pgTable("shifts", {
  id: serial("id").primaryKey(),
  employeeId: integer("employee_id").notNull().references(() => users.id),
  workDate: date("work_date").notNull(),
  baseCents: integer("base_cents").notNull(),
  payoutId: integer("payout_id").references(() => payouts.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [uniqueIndex("shifts_employee_date_unique").on(table.employeeId, table.workDate)]);

export const sales = pgTable("sales", {
  id: serial("id").primaryKey(),
  employeeId: integer("employee_id").notNull().references(() => users.id),
  workDate: date("work_date").notNull(),
  service: varchar("service", { length: 200 }).notNull(),
  revenueCents: integer("revenue_cents").notNull(),
  costCents: integer("cost_cents").notNull().default(0),
  commissionBps: integer("commission_bps").notNull(),
  payoutId: integer("payout_id").references(() => payouts.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Новая таблица: расходы сотрудников (затраты из своего кармана).
// 100% суммы расхода прибавляется к выплате. Только ДОБАВЛЕНИЕ таблицы —
// существующие данные (users, sales, shifts, payouts) не изменяются и не удаляются.
export const expenses = pgTable("expenses", {
  id: serial("id").primaryKey(),
  employeeId: integer("employee_id").notNull().references(() => users.id),
  workDate: date("work_date").notNull(),
  description: varchar("description", { length: 200 }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  payoutId: integer("payout_id").references(() => payouts.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Новая таблица: расходы компании (0% к выплате сотрудника).
// Любой сотрудник может внести расход компании — сумма НЕ прибавляется к выплате.
// Только ДОБАВЛЕНИЕ таблицы, существующие данные не затрагиваются.
export const companyExpenses = pgTable("company_expenses", {
  id: serial("id").primaryKey(),
  employeeId: integer("employee_id").notNull().references(() => users.id),
  workDate: date("work_date").notNull(),
  description: varchar("description", { length: 200 }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Новая таблица: детализированная себестоимость продажи (список затрат).
// Каждая строка — отдельная затрата (запчасть/ремонт) с ценой.
// Сумма строк = sales.costCents (хранится отдельно для совместимости).
// ON DELETE CASCADE: при удалении продажи строки удаляются автоматически.
// Только ДОБАВЛЕНИЕ таблицы, существующие данные не затрагиваются.
export const saleCosts = pgTable("sale_costs", {
  id: serial("id").primaryKey(),
  saleId: integer("sale_id").notNull().references(() => sales.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull(),
  amountCents: integer("amount_cents").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
