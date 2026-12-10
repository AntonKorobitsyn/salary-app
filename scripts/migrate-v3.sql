-- Миграция v3: расходы компании + детализированная себестоимость продажи.
-- Аддитивная: только создание НОВЫХ таблиц. Существующие таблицы (users, sales,
-- shifts, payouts, expenses) и их данные НЕ изменяются и НЕ удаляются.
--
-- Применение:
--   psql "postgresql://postgres:1234@127.0.0.1:5432/app_db" -f scripts/migrate-v3.sql
-- или через drizzle-kit:
--   npx drizzle-kit push
--
-- Бэкап (на всякий случай):
--   pg_dump "postgresql://postgres:1234@127.0.0.1:5432/app_db" > backup_before_v3.sql

-- 1. Расходы компании (0% к выплате сотрудника).
CREATE TABLE IF NOT EXISTS company_expenses (
  id          SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES users(id),
  work_date   DATE NOT NULL,
  description VARCHAR(200) NOT NULL,
  amount_cents INTEGER NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Детализированная себестоимость продажи (список затрат на ремонт/запчасти).
--    Сумма строк = sales.cost_cents. При удалении продажи строки удаляются (CASCADE).
CREATE TABLE IF NOT EXISTS sale_costs (
  id          SERIAL PRIMARY KEY,
  sale_id     INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  title       VARCHAR(200) NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Индекс для быстрого поиска затрат по продаже.
CREATE INDEX IF NOT EXISTS sale_costs_sale_id_idx ON sale_costs(sale_id);
