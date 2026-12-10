-- Безопасная аддитивная миграция: создаёт ТОЛЬКО новую таблицу expenses.
-- Существующие таблицы и данные (users, sales, shifts, payouts, settings) не изменяются.
-- Применить: psql "postgresql://postgres:1234@127.0.0.1:5432/app_db" -f scripts/migrate-expenses.sql

CREATE TABLE IF NOT EXISTS expenses (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES users(id),
  work_date date NOT NULL,
  description varchar(200) NOT NULL,
  amount_cents integer NOT NULL,
  payout_id integer REFERENCES payouts(id),
  created_at timestamp NOT NULL DEFAULT now()
);
