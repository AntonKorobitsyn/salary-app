"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { appRequest, sessionExpiredEvent } from "@/lib/api-client";
import { EmployeeNameEditor } from "./components/employee-name-editor";
import { Archive, ArrowRight, ArrowUpRight, BarChart3, Building2, Banknote, CalendarCheck2, CalendarDays, Check, ChevronDown, CircleHelp, Eye, EyeOff, LayoutDashboard, LockKeyhole, LogOut, Menu, MoreHorizontal, Pencil, Plus, ReceiptText, Search, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, TrendingUp, UserRound, UsersRound, Wallet, X } from "lucide-react";

type Person = { id: number; name: string; username: string; role: string; baseCents: number | null; commissionBps: number | null };
type Shift = { id: number; employeeId: number; workDate: string; baseCents: number; payoutId: number | null };
type Sale = { id: number; employeeId: number; workDate: string; service: string; revenueCents: number; costCents: number; commissionBps: number; payoutId: number | null };
type Expense = { id: number; employeeId: number; workDate: string; description: string; amountCents: number; payoutId: number | null };
type CompanyExpense = { id: number; employeeId: number; workDate: string; description: string; amountCents: number; createdAt: string };
type SaleCost = { id: number; saleId: number; title: string; amountCents: number };
type Payout = { id: number; employeeId: number; totalCents: number; baseCents: number; commissionCents: number; shiftCount: number; saleCount: number; paidAt: string };
type Data = { user: Person; settings: { baseCents: number; commissionBps: number }; employees: Person[]; users: Person[]; shifts: Shift[]; sales: Sale[]; expenses: Expense[]; companyExpenses: CompanyExpense[]; saleCosts: SaleCost[]; payouts: Payout[] };
type Tab = "overview" | "sales" | "expenses" | "companyExpenses" | "stats" | "shifts" | "archive" | "settings" | "team";
type Modal = "sale" | "expense" | "companyExpense" | "shift" | "employee" | "password" | "archive" | null;
type SaleForm = { id: number; employeeId: number; workDate: string; service: string; revenue: string; costItems: { title: string; amount: string }[]; rate: string };
type ExpenseForm = { id: number; employeeId: number; workDate: string; description: string; amount: string };
type CompanyExpenseForm = { id: number; employeeId: number; workDate: string; description: string; amount: string };
type ShiftForm = { id: number; employeeId: number; workDate: string; base: string };
type EmployeeForm = { id: number; name: string; username: string; password: string; useCustom: boolean; base: string; rate: string };

const rub = (cents: number) => `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(cents / 100)} ₽`;
const dateText = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" });
const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; };
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmtRange = (from: string, to: string) => { const fmt = (s: string) => s ? new Date(`${s}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" }) : "…"; return from || to ? `${fmt(from)} — ${fmt(to)}` : "За всё время"; };
const salePay = (sale: Sale) => Math.round(Math.max(0, sale.revenueCents - sale.costCents) * sale.commissionBps / 10000);
const toCents = (value: string) => Math.max(0, Math.round(Number(value.replace(",", ".")) * 100));
const toRateBps = (value: string) => Math.max(0, Math.round(Number(value.replace(",", ".")) * 100));
const cleanMoney = (cents: number | null) => cents === null ? "" : String(cents / 100);
const cleanRate = (bps: number | null) => bps === null ? "" : String(bps / 100);

// Поле ввода чисел: step="any" полностью отключает нативную проверку
// кратности ("Введите допустимое значение. Ближайшие: ..."), поэтому
// с клавиатуры принимается ЛЮБОЕ число. Шаг 100/5 остаётся только для
// колеса мыши: когда поле в фокусе, оно меняет значение на ±wheelStep.
// Слушатель вешается напрямую с passive: false, иначе preventDefault()
// в React-обработчике onWheel игнорируется браузером.
type WheelNumberInputProps = { value: string; onChange: (value: string) => void; wheelStep: number; max?: number; placeholder?: string; required?: boolean; autoFocus?: boolean };
function WheelNumberInput({ value, onChange, wheelStep, max, placeholder, required, autoFocus }: WheelNumberInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef({ value, onChange, wheelStep, max });
  latest.current = { value, onChange, wheelStep, max };
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const handleWheel = (event: WheelEvent) => {
      if (document.activeElement !== input || !event.deltaY) return; // без фокуса страница прокручивается как обычно
      event.preventDefault();
      const state = latest.current;
      const parsed = Number(state.value.replace(",", "."));
      const current = Number.isFinite(parsed) ? parsed : 0;
      let next = Math.round(current + (event.deltaY < 0 ? state.wheelStep : -state.wheelStep));
      next = Math.max(0, next);
      if (typeof state.max === "number") next = Math.min(state.max, next);
      state.onChange(String(next));
    };
    input.addEventListener("wheel", handleWheel, { passive: false });
    return () => input.removeEventListener("wheel", handleWheel);
  }, []);
  return <input ref={ref} type="number" inputMode="numeric" min="0" max={max} step="any" data-wheel-step={wheelStep} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} required={required} autoFocus={autoFocus} title={`Колесо мыши: ±${wheelStep}${typeof max === "number" ? "%" : " ₽"}. С клавиатуры — любое число.`} />;
}

export default function HomePage() {
  const sessionVersion = useRef(0);
  const dataVersion = useRef(0);
  const refreshVersion = useRef(0);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [savedEmployeeId, setSavedEmployeeId] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [modal, setModal] = useState<Modal>(null);
  const [selected, setSelected] = useState(0);
  const [target, setTarget] = useState(0);
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [login, setLogin] = useState({ username: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [saleForm, setSaleForm] = useState<SaleForm>({ id: 0, employeeId: 0, workDate: today(), service: "", revenue: "", costItems: [{ title: "", amount: "" }], rate: "10" });
  const [expenseForm, setExpenseForm] = useState<ExpenseForm>({ id: 0, employeeId: 0, workDate: today(), description: "", amount: "" });
  const [shiftForm, setShiftForm] = useState<ShiftForm>({ id: 0, employeeId: 0, workDate: today(), base: "700" });
  const [employeeForm, setEmployeeForm] = useState<EmployeeForm>({ id: 0, name: "", username: "", password: "", useCustom: false, base: "", rate: "" });
  const [newPassword, setNewPassword] = useState("");
  const [base, setBase] = useState("700");
  const [rate, setRate] = useState("10");
  const [companyExpenseForm, setCompanyExpenseForm] = useState<CompanyExpenseForm>({ id: 0, employeeId: 0, workDate: today(), description: "", amount: "" });
  const [statsEmployee, setStatsEmployee] = useState(0);
  const [statsPreset, setStatsPreset] = useState("all");
  const [statsDateFrom, setStatsDateFrom] = useState("");
  const [statsDateTo, setStatsDateTo] = useState("");

  const load = useCallback(async (silent = false) => {
    const version = sessionVersion.current;
    const revision = dataVersion.current;
    const requestNumber = ++refreshVersion.current;
    const isCurrent = () => version === sessionVersion.current && revision === dataVersion.current && requestNumber === refreshVersion.current;
    try {
      const { response, body } = await appRequest<Data>();
      if (!isCurrent()) return;
      if (!response.ok) throw new Error(body.error || "Не удалось загрузить кабинет");
      if (body.data) {
        setData(body.data);
        if (!silent) {
          setBase(String(body.data.settings.baseCents / 100));
          setRate(String(body.data.settings.commissionBps / 100));
        }
      } else if (body.authenticated === false) setData(null);
    } catch (fetchError) {
      if (!isCurrent() || silent) return;
      setData(null);
      setError(fetchError instanceof Error ? fetchError.message : "Не удалось подключиться к серверу");
    } finally { if (!silent && version === sessionVersion.current) setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const activeUserId = data?.user.id;
  useEffect(() => {
    if (!activeUserId) return;
    const sync = () => { if (document.visibilityState === "visible") void load(true); };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    const timer = window.setInterval(sync, 5000);
    return () => { window.removeEventListener("focus", sync); document.removeEventListener("visibilitychange", sync); window.clearInterval(timer); };
  }, [activeUserId, load]);
  useEffect(() => {
    function sessionExpired() {
      sessionVersion.current += 1;
      dataVersion.current += 1;
      setData(null);
      setSavedEmployeeId(null);
      setLoading(false);
      setModal(null);
      setSelected(0);
      setTarget(0);
      setSearch("");
      setDateFilter("");
      setSidebarOpen(false);
      setNewPassword("");
      setCompanyExpenseForm({ id: 0, employeeId: 0, workDate: today(), description: "", amount: "" });
      setStatsEmployee(0);
      setStatsPreset("all");
      setStatsDateFrom("");
      setStatsDateTo("");
      setLogin({ username: "", password: "" });
      setNotice("");
      setError("Сессия завершилась. Войдите в аккаунт ещё раз.");
    }
    window.addEventListener(sessionExpiredEvent, sessionExpired);
    return () => window.removeEventListener(sessionExpiredEvent, sessionExpired);
  }, []);

  async function action(payload: Record<string, unknown>, message?: string) {
    setBusy(true); setError(""); setNotice("");
    if (payload.action === "login" || payload.action === "logout") sessionVersion.current += 1;
    try {
      const { response, body } = await appRequest<Data>(payload);
      if (!response.ok) throw new Error(body.error || "Ошибка запроса");
      dataVersion.current += 1;
      if (payload.action === "logout") {
        setData(null);
        setSavedEmployeeId(null);
        setTab("overview");
        setSelected(0);
        setTarget(0);
        setSearch("");
        setDateFilter("");
        setSidebarOpen(false);
        setLogin({ username: "", password: "" });
        setShowPassword(false);
        setNewPassword("");
        setSaleForm({ id: 0, employeeId: 0, workDate: today(), service: "", revenue: "", costItems: [{ title: "", amount: "" }], rate: "10" });
        setExpenseForm({ id: 0, employeeId: 0, workDate: today(), description: "", amount: "" });
        setShiftForm({ id: 0, employeeId: 0, workDate: today(), base: "700" });
        setEmployeeForm({ id: 0, name: "", username: "", password: "", useCustom: false, base: "", rate: "" });
        setCompanyExpenseForm({ id: 0, employeeId: 0, workDate: today(), description: "", amount: "" });
        setStatsEmployee(0);
        setStatsPreset("all");
        setStatsDateFrom("");
        setStatsDateTo("");
        setNotice("Вы вышли из аккаунта. Теперь можно войти под другим пользователем.");
      } else if (body.data) {
        setData(body.data);
        setBase(String(body.data.settings.baseCents / 100));
        setRate(String(body.data.settings.commissionBps / 100));
        if (payload.action === "login") {
          setLogin({ username: "", password: "" });
          setTab("overview");
          setSelected(0);
          setTarget(0);
          setSearch("");
          setDateFilter("");
          setStatsEmployee(0);
          setStatsPreset("all");
          setStatsDateFrom("");
          setStatsDateTo("");
          setSidebarOpen(false);
        }
      } else if (payload.action === "login") throw new Error("Не удалось открыть кабинет. Попробуйте ещё раз.");
      setModal(null);
      if (payload.action === "updateEmployee" && typeof payload.id === "number") setSavedEmployeeId(payload.id);
      if (message) setNotice(message);
      return true;
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Ошибка"); return false; }
    finally { setBusy(false); }
  }

  const admin = data?.user.role === "admin";
  const people = useMemo(() => data?.employees || [], [data]);
  const personRates = useCallback((person?: Pick<Person, "baseCents" | "commissionBps"> | null) => {
    const defaults = data?.settings || { baseCents: 70000, commissionBps: 1000 };
    return { baseCents: person?.baseCents ?? defaults.baseCents, commissionBps: person?.commissionBps ?? defaults.commissionBps };
  }, [data]);
  const displayName = useCallback((id: number) => people.find(person => person.id === id)?.name || data?.user.name || "Сотрудник", [people, data]);
  const visible = useCallback((employeeId: number) => !admin || !selected || employeeId === selected, [admin, selected]);
  // Расходы видны только администратору и автору записи. Сервер тоже фильтрует,
  // но проверка на клиенте защищает уже загруженные/устаревшие данные вкладки.
  const expenseVisible = useCallback((employeeId: number) => !!admin || employeeId === data?.user.id, [admin, data?.user.id]);
  const payoutVisible = useCallback((employeeId: number) => visible(employeeId) && (!!admin || employeeId === data?.user.id), [admin, visible, data?.user.id]);
  const activeSales = useMemo(() => (data?.sales || []).filter(sale => !sale.payoutId && visible(sale.employeeId)), [data, visible]);
  const activeExpenses = useMemo(() => (data?.expenses || []).filter(expense => !expense.payoutId && visible(expense.employeeId) && expenseVisible(expense.employeeId)), [data, visible, expenseVisible]);
  const activeShifts = useMemo(() => (data?.shifts || []).filter(shift => !shift.payoutId && visible(shift.employeeId)), [data, visible]);
  const baseTotal = activeShifts.reduce((sum, shift) => sum + shift.baseCents, 0);
  const commissionTotal = activeSales.reduce((sum, sale) => sum + salePay(sale), 0);
  const expenseTotal = activeExpenses.reduce((sum, expense) => sum + expense.amountCents, 0); // 100% расхода — к выплате
  const revenueTotal = activeSales.reduce((sum, sale) => sum + sale.revenueCents, 0);
  const totalPay = baseTotal + commissionTotal + expenseTotal;
  const filteredSales = activeSales.filter(sale => (!dateFilter || sale.workDate === dateFilter) && (sale.service.toLowerCase().includes(search.toLowerCase()) || displayName(sale.employeeId).toLowerCase().includes(search.toLowerCase())));
  const filteredExpenses = activeExpenses.filter(expense => (!dateFilter || expense.workDate === dateFilter) && (expense.description.toLowerCase().includes(search.toLowerCase()) || displayName(expense.employeeId).toLowerCase().includes(search.toLowerCase())));
  const salesByDate = useMemo(() => {
    const groups = new Map<string, Sale[]>();
    for (const sale of filteredSales) {
      const list = groups.get(sale.workDate) || [];
      list.push(sale);
      groups.set(sale.workDate, list);
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, items]) => ({ date, items }));
  }, [filteredSales]);
  const expensesByDate = useMemo(() => {
    const groups = new Map<string, Expense[]>();
    for (const expense of filteredExpenses) {
      const list = groups.get(expense.workDate) || [];
      list.push(expense);
      groups.set(expense.workDate, list);
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, items]) => ({ date, items }));
  }, [filteredExpenses]);
  const activeCompanyExpenses = useMemo(() => (data?.companyExpenses || []).filter(expense => visible(expense.employeeId)), [data, visible]);
  const filteredCompanyExpenses = activeCompanyExpenses.filter(expense => (!dateFilter || expense.workDate === dateFilter) && (expense.description.toLowerCase().includes(search.toLowerCase()) || displayName(expense.employeeId).toLowerCase().includes(search.toLowerCase())));
  const companyExpensesByDate = useMemo(() => {
    const groups = new Map<string, CompanyExpense[]>();
    for (const expense of filteredCompanyExpenses) {
      const list = groups.get(expense.workDate) || [];
      list.push(expense);
      groups.set(expense.workDate, list);
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, items]) => ({ date, items }));
  }, [filteredCompanyExpenses]);
  const employeeStats = people.map(person => {
    const employeeSales = (data?.sales || []).filter(sale => sale.employeeId === person.id && !sale.payoutId);
    const employeeExpenses = (data?.expenses || []).filter(expense => expense.employeeId === person.id && !expense.payoutId && expenseVisible(expense.employeeId));
    const employeeShifts = (data?.shifts || []).filter(shift => shift.employeeId === person.id && !shift.payoutId);
    const shiftPay = employeeShifts.reduce((sum, shift) => sum + shift.baseCents, 0);
    const salesPay = employeeSales.reduce((sum, sale) => sum + salePay(sale), 0);
    const expensePay = employeeExpenses.reduce((sum, expense) => sum + expense.amountCents, 0);
    return { ...person, sales: employeeSales.length, expenses: employeeExpenses.length, expenseSum: expensePay, shifts: employeeShifts.length, revenue: employeeSales.reduce((sum, sale) => sum + sale.revenueCents, 0), base: shiftPay, commission: salesPay, total: shiftPay + salesPay + expensePay, customTerms: person.baseCents !== null || person.commissionBps !== null };
  });

  function employeeRenamed(id: number, name: string) {
    dataVersion.current += 1;
    const rename = (person: Person) => person.id === id ? { ...person, name } : person;
    setData(previous => previous ? { ...previous, employees: previous.employees.map(rename), users: previous.users.map(rename), user: rename(previous.user) } : previous);
    setSavedEmployeeId(id);
    setNotice(`Имя сотрудника сохранено: ${name}`);
    setError("");
  }

  function openSale() {
    const employeeId = admin ? selected || people[0]?.id || 0 : data?.user.id || 0;
    const person = people.find(item => item.id === employeeId) || data?.user;
    const rates = personRates(person);
    setSaleForm({ id: 0, employeeId, workDate: today(), service: "", revenue: "", costItems: [{ title: "", amount: "" }], rate: String(rates.commissionBps / 100) });
    setRateOpen(false);
    openModal("sale");
  }
  function editSale(sale: Sale) {
    const existingCosts = (data?.saleCosts || []).filter(c => c.saleId === sale.id);
    setSaleForm({ id: sale.id, employeeId: sale.employeeId, workDate: sale.workDate, service: sale.service, revenue: String(sale.revenueCents / 100), costItems: existingCosts.length ? existingCosts.map(c => ({ title: c.title, amount: String(c.amountCents / 100) })) : sale.costCents > 0 ? [{ title: "Себестоимость", amount: String(sale.costCents / 100) }] : [{ title: "", amount: "" }], rate: String(sale.commissionBps / 100) });
    setRateOpen(false);
    openModal("sale");
  }
  function openExpense() {
    const employeeId = admin ? selected || people[0]?.id || 0 : data?.user.id || 0;
    setExpenseForm({ id: 0, employeeId, workDate: today(), description: "", amount: "" });
    openModal("expense");
  }
  function editExpense(expense: Expense) {
    setExpenseForm({ id: expense.id, employeeId: expense.employeeId, workDate: expense.workDate, description: expense.description, amount: String(expense.amountCents / 100) });
    openModal("expense");
  }
  function openShift() {
    const employeeId = admin ? selected || people[0]?.id || 0 : data?.user.id || 0;
    const person = people.find(item => item.id === employeeId) || data?.user;
    const rates = personRates(person);
    setShiftForm({ id: 0, employeeId, workDate: today(), base: String(rates.baseCents / 100) });
    openModal("shift");
  }
  function editShift(shift: Shift) {
    setShiftForm({ id: shift.id, employeeId: shift.employeeId, workDate: shift.workDate, base: String(shift.baseCents / 100) });
    openModal("shift");
  }
  function openEmployee(person?: Person) {
    const rates = personRates(person);
    setEmployeeForm(person ? { id: person.id, name: person.name, username: person.username, password: "", useCustom: person.baseCents !== null || person.commissionBps !== null, base: cleanMoney(rates.baseCents), rate: cleanRate(rates.commissionBps) } : { id: 0, name: "", username: "", password: "", useCustom: false, base: "", rate: "" });
    openModal("employee");
  }
  function openPassword(userId: number) { setTarget(userId); setNewPassword(""); openModal("password"); }
  function openArchive(userId: number) { setTarget(userId); openModal("archive"); }
  function openModal(next: Modal) { setError(""); setModal(next); }

  function submitSale(event: FormEvent) {
    event.preventDefault();
    const costItems = saleForm.costItems.filter(item => item.title.trim() || toCents(item.amount) > 0).map(item => ({ title: item.title.trim() || "Без названия", amountCents: toCents(item.amount) }));
    const costCents = costItems.reduce((sum, item) => sum + item.amountCents, 0);
    const payload: Record<string, unknown> = { action: saleForm.id ? "updateSale" : "addSale", id: saleForm.id, employeeId: saleForm.employeeId, workDate: saleForm.workDate, service: saleForm.service, revenueCents: toCents(saleForm.revenue), costCents, costItems, commissionBps: toRateBps(saleForm.rate) };
    void action(payload, saleForm.id ? "Условия продажи обновлены" : "Продажа добавлена, зарплата пересчитана");
  }
  function submitExpense(event: FormEvent) {
    event.preventDefault();
    const payload: Record<string, unknown> = { action: expenseForm.id ? "updateExpense" : "addExpense", id: expenseForm.id, employeeId: expenseForm.employeeId, workDate: expenseForm.workDate, description: expenseForm.description, amountCents: toCents(expenseForm.amount) };
    void action(payload, expenseForm.id ? "Расход обновлён" : "Расход добавлен — 100% суммы войдёт в выплату");
  }
  function openCompanyExpense() {
    const employeeId = admin ? selected || people[0]?.id || 0 : data?.user.id || 0;
    setCompanyExpenseForm({ id: 0, employeeId, workDate: today(), description: "", amount: "" });
    openModal("companyExpense");
  }
  function editCompanyExpense(expense: CompanyExpense) {
    setCompanyExpenseForm({ id: expense.id, employeeId: expense.employeeId, workDate: expense.workDate, description: expense.description, amount: String(expense.amountCents / 100) });
    openModal("companyExpense");
  }
  function submitCompanyExpense(event: FormEvent) {
    event.preventDefault();
    const payload: Record<string, unknown> = { action: companyExpenseForm.id ? "updateCompanyExpense" : "addCompanyExpense", id: companyExpenseForm.id, employeeId: companyExpenseForm.employeeId, workDate: companyExpenseForm.workDate, description: companyExpenseForm.description, amountCents: toCents(companyExpenseForm.amount) };
    void action(payload, companyExpenseForm.id ? "Расход компании обновлён" : "Расход компании добавлен — 0% к выплате");
  }
  function submitShift(event: FormEvent) {
    event.preventDefault();
    const payload: Record<string, unknown> = { action: shiftForm.id ? "updateShift" : "addShift", id: shiftForm.id, employeeId: shiftForm.employeeId, workDate: shiftForm.workDate, baseCents: toCents(shiftForm.base) };
    void action(payload, shiftForm.id ? "Ставка смены обновлена" : "Рабочий день добавлен");
  }
  function submitEmployee(event: FormEvent) {
    event.preventDefault();
    const useCustom = employeeForm.useCustom;
    const original = people.find(person => person.id === employeeForm.id);
    const hadCustomTerms = original && (original.baseCents !== null || original.commissionBps !== null);
    const baseValue = toCents(employeeForm.base);
    const rateValue = toRateBps(employeeForm.rate);
    const baseCents = !useCustom || (hadCustomTerms && original.baseCents === null && baseValue === data?.settings.baseCents) ? null : baseValue;
    const commissionBps = !useCustom || (hadCustomTerms && original.commissionBps === null && rateValue === data?.settings.commissionBps) ? null : rateValue;
    const payload: Record<string, unknown> = { action: employeeForm.id ? "updateEmployee" : "addEmployee", id: employeeForm.id, name: employeeForm.name, username: employeeForm.username, password: employeeForm.password, useCustom, baseCents, commissionBps };
    void action(payload, employeeForm.id ? "Данные сотрудника обновлены" : "Сотрудник добавлен");
  }

  const nav: { id: Tab; label: string; icon: typeof LayoutDashboard }[] = [
    { id: "overview", label: "Обзор", icon: LayoutDashboard },
    { id: "sales", label: "Продажи", icon: ReceiptText },
    { id: "expenses", label: "Расходы", icon: Banknote },
    { id: "companyExpenses", label: "Расходы компании", icon: Building2 },
    { id: "shifts", label: "Рабочие дни", icon: CalendarDays },
    { id: "archive", label: "Архив выплат", icon: Archive },
    ...(admin ? [{ id: "stats" as Tab, label: "Статистика", icon: BarChart3 }, { id: "team" as Tab, label: "Сотрудники", icon: UsersRound }, { id: "settings" as Tab, label: "Настройки", icon: SlidersHorizontal }] : []),
  ];
  const title: Record<Tab, string> = { overview: "Обзор", sales: "Продажи", expenses: "Расходы", companyExpenses: "Расходы компании", stats: "Статистика", shifts: "Рабочие дни", archive: "Архив выплат", settings: "Настройки", team: "Сотрудники" };
  const currentSalePerson = people.find(person => person.id === Number(saleForm.employeeId)) || data?.user;
  const currentSaleRates = personRates(currentSalePerson);
  const previewRate = toRateBps(saleForm.rate);
  const currentShiftPerson = people.find(person => person.id === Number(shiftForm.employeeId)) || data?.user;
  const effectiveShiftBase = shiftForm.id ? toCents(shiftForm.base) : admin ? toCents(shiftForm.base) : personRates(currentShiftPerson).baseCents;
  const modalTitle: Record<Exclude<Modal, null>, string> = { sale: saleForm.id ? "Изменить продажу" : "Новая продажа", expense: expenseForm.id ? "Изменить расход" : "Новый расход", companyExpense: companyExpenseForm.id ? "Изменить расход компании" : "Новый расход компании", shift: shiftForm.id ? "Изменить смену" : "Добавить смену", employee: employeeForm.id ? "Настройки сотрудника" : "Новый сотрудник", password: "Смена пароля", archive: "Подтвердить выплату" };
  const modalText: Record<Exclude<Modal, null>, string> = { sale: saleForm.id ? "Обновите данные и процент ещё не оплаченной записи" : "Заполните данные услуги для расчёта комиссии — процент можно изменить отдельной кнопкой", expense: expenseForm.id ? "Обновите данные ещё не оплаченного расхода" : "Затраты из своего кармана — 100% суммы автоматически прибавится к выплате", companyExpense: companyExpenseForm.id ? "Обновите данные расхода компании" : "Расход компании — 0% к выплате сотрудника", shift: shiftForm.id ? "Измените фиксированную ставку активной смены" : "Отметьте рабочий день для начисления ставки", employee: "Логин, имя и индивидуальные условия оплаты", password: "Установите новый пароль для аккаунта", archive: "Начисления будут перенесены в архив" };

  if (loading) return <div className="loading-screen"><div className="brand-mark"><Wallet size={27} strokeWidth={2.3} /></div><p>Загружаем кабинет...</p></div>;

  if (!data) return (
    <main className="login-page">
      <div className="login-visual">
        <div className="login-brand"><div className="brand-mark"><Wallet size={24} /></div><span>смена<span className="brand-dot">.</span></span></div>
        <div className="login-visual-content"><div className="visual-pill"><Sparkles size={15} /> УЧЁТ БЕЗ ТАБЛИЦ</div><h1>Каждая смена.<br />Каждая продажа.<br /><em>Всё учтено.</em></h1><p>Простой и прозрачный расчёт зарплаты для вашей команды. Больше никакой ручной арифметики.</p><div className="visual-card"><div className="visual-card-top"><span>Зарплата за период</span><span className="live-dot">Актуально</span></div><strong>18 450 ₽</strong><div className="visual-card-bottom"><span>Смены <b>7 000 ₽</b></span><span>Продажи <b>11 450 ₽</b></span></div></div></div>
        <div className="login-footer">Создано для команд, которые ценят своё время.</div>
      </div>
      <div className="login-panel">
        <div className="login-mobile-brand"><div className="brand-mark"><Wallet size={23} /></div><b>смена<span className="brand-dot">.</span></b></div>
        <div className="login-box"><div className="login-icon"><LockKeyhole size={23} /></div><h2>С возвращением</h2><p className="login-sub">Войдите, чтобы продолжить работу</p>
          {notice && <div className="notice" role="status"><Check size={16} />{notice}</div>}
          <form onSubmit={event => { event.preventDefault(); void action({ action: "login", ...login }); }}>
            <label>Логин<input autoComplete="username" placeholder="Ваш логин" value={login.username} onChange={event => setLogin({ ...login, username: event.target.value })} required /></label>
            <label>Пароль<div className="password-wrap"><input autoComplete="current-password" type={showPassword ? "text" : "password"} placeholder="Введите пароль" value={login.password} onChange={event => setLogin({ ...login, password: event.target.value })} required /><button type="button" onClick={() => setShowPassword(!showPassword)} aria-label="Показать пароль">{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
            {error && <div className="form-error">{error}</div>}
            <button className="primary-button login-submit" disabled={busy} type="submit">{busy ? "Входим..." : "Войти в кабинет"}<ArrowRight size={18} /></button>
          </form>
          <div className="demo-box"><div className="demo-title"><CircleHelp size={16} /> Первый вход</div><p>Администратор: <b>admin</b> / <b>admin123</b><br />Сотрудники: <b>anton</b> или <b>artur</b> / <b>123456</b></p><small>После входа рекомендуем сменить пароли.</small></div>
        </div><p className="login-copyright">© {new Date().getFullYear()} смена. Учёт, в котором всё сходится.</p>
      </div>
    </main>
  );

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand"><div className="brand-mark"><Wallet size={23} strokeWidth={2.2} /></div><span>смена<span className="brand-dot">.</span></span><button className="mobile-close" onClick={() => setSidebarOpen(false)}><X size={20} /></button></div>
        <div className="workspace"><div className="workspace-avatar">{data.user.name.charAt(0)}</div><div><strong>Рабочее пространство</strong><small>{data.user.username}</small></div><ChevronDown size={15} /></div>
        <div className="sidebar-label">РАБОЧЕЕ ПРОСТРАНСТВО</div>
        <nav className="sidebar-nav">{nav.map(item => <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => { setTab(item.id); setSidebarOpen(false); setError(""); }}><item.icon size={19} strokeWidth={1.9} /><span>{item.label}</span>{item.id === "sales" && data.sales.some(sale => !sale.payoutId) && <i>{data.sales.filter(sale => !sale.payoutId).length}</i>}</button>)}</nav>
        <div className="sidebar-bottom"><div className="sidebar-help"><div className="help-icon"><CircleHelp size={19} /></div><strong>Всё под контролем</strong><p>Продажи, расходы, смены, ставки сотрудников и выплаты в одном месте.</p></div><button className="sidebar-user" onClick={() => openPassword(data.user.id)}><div className="user-avatar">{data.user.name.charAt(0)}</div><div><strong>{data.user.name}</strong><small>{admin ? "Администратор" : "Сотрудник"}</small></div><MoreHorizontal size={18} /></button><button type="button" className="logout-button" disabled={busy} onClick={() => void action({ action: "logout" })}><LogOut size={17} /> Выйти из аккаунта</button></div>
      </aside>{sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}
      <div className="main-area"><header className="topbar"><div className="topbar-left"><button className="menu-toggle" onClick={() => setSidebarOpen(true)}><Menu size={22} /></button><span>Рабочее пространство</span><span className="breadcrumb-slash">/</span><strong>{title[tab]}</strong></div><div className="topbar-right"><span className="topbar-date"><CalendarDays size={16} />{new Date().toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })}</span><div className="topbar-separator" /><div className="topbar-avatar" title={data.user.name}>{data.user.name.charAt(0)}</div><button type="button" className="topbar-logout" aria-label="Выйти из аккаунта" title="Выйти и сменить пользователя" disabled={busy} onClick={() => void action({ action: "logout" })}><LogOut size={16} /><span>Выйти</span></button></div></header>
        <main className="content">
          <div className="page-heading"><div><div className="eyebrow">{admin ? "ПАНЕЛЬ АДМИНИСТРАТОРА" : "ЛИЧНЫЙ КАБИНЕТ"}</div><h1>{tab === "overview" ? `Добрый день, ${data.user.name.split(" ")[0]}!` : title[tab]}</h1><p>{tab === "overview" ? "Вот как идут дела с начислениями на сегодня." : ({ sales: "Все продажи, сгруппированные по датам, с поиском по дате и услуге.", expenses: "Ваши затраты из своего кармана — 100% суммы автоматически прибавляется к выплате.", companyExpenses: "Расходы компании — 0% к выплате сотрудника.", stats: "Сводка по выручке, прибыли и расходам с фильтром по сотрудникам.", shifts: "Отмечайте рабочие дни — индивидуальная ставка начислится автоматически.", archive: "История завершённых выплат и оплаченных записей.", settings: "Общие условия оплаты для команды по умолчанию.", team: "Имена, логины и персональные ставки сотрудников." } as Record<string, string>)[tab]}</p></div><div className="heading-actions">{tab === "overview" || tab === "sales" ? <button className="primary-button" onClick={openSale}><Plus size={18} /> Добавить продажу</button> : tab === "expenses" ? <button className="primary-button" onClick={openExpense}><Plus size={18} /> Добавить расход</button> : tab === "companyExpenses" ? <button className="primary-button" onClick={openCompanyExpense}><Plus size={18} /> Добавить расход компании</button> : tab === "shifts" ? <button className="primary-button" onClick={openShift}><Plus size={18} /> Добавить смену</button> : tab === "team" ? <button className="primary-button" onClick={() => openEmployee()}><Plus size={18} /> Сотрудник</button> : null}</div></div>
          {notice && <div className="notice"><Check size={16} />{notice}<button onClick={() => setNotice("")}><X size={15} /></button></div>}{error && !modal && <div className="page-error">{error}<button onClick={() => setError("")}><X size={15} /></button></div>}
          {admin && (tab === "overview" || tab === "sales" || tab === "expenses" || tab === "companyExpenses" || tab === "shifts" || tab === "archive") && <div className="filter-row"><span>Показать данные:</span><div className="select-wrap"><select value={selected} onChange={event => setSelected(Number(event.target.value))}><option value={0}>Все сотрудники</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select><ChevronDown size={15} /></div></div>}

          {tab === "overview" && <>
            <div className="stats-grid">
              <div className="stat-card stat-featured"><div className="stat-top"><span>К выплате сейчас</span><div className="stat-icon"><Wallet size={21} /></div></div><div className="stat-value">{rub(totalPay)}</div><div className="stat-footer"><span className="stat-badge"><ArrowUpRight size={14} /> Актуально</span><span>за текущий период · расходы {rub(expenseTotal)}</span></div><div className="featured-decoration" /></div>
              <div className="stat-card"><div className="stat-top"><span>Выручка</span><div className="stat-icon amber"><TrendingUp size={20} /></div></div><div className="stat-value">{rub(revenueTotal)}</div><div className="stat-footer">По {activeSales.length} {activeSales.length === 1 ? "продаже" : "продажам"}</div></div>
              <div className="stat-card"><div className="stat-top"><span>Рабочие дни</span><div className="stat-icon blue"><CalendarCheck2 size={20} /></div></div><div className="stat-value">{activeShifts.length} <span className="stat-unit">смен</span></div><div className="stat-footer">Фиксированная часть {rub(baseTotal)}</div></div>
              <div className="stat-card"><div className="stat-top"><span>Процент с прибыли</span><div className="stat-icon purple"><Banknote size={20} /></div></div><div className="stat-value">{rub(commissionTotal)}</div><div className="stat-footer">Индивидуальные ставки учитываются автоматически</div></div>
              <div className="stat-card"><div className="stat-top"><span>Расходы</span><div className="stat-icon teal"><ReceiptText size={20} /></div></div><div className="stat-value">{rub(expenseTotal)}</div><div className="stat-footer">100% к выплате · {activeExpenses.length} {activeExpenses.length === 1 ? "расход" : "расходов"}</div></div>
            </div>
            <div className="overview-middle">
              <div className="panel earnings-panel"><div className="panel-head"><div><h2>Структура заработка</h2><p>Как складывается сумма к выплате</p></div><div className="panel-icon"><SlidersHorizontal size={18} /></div></div><div className="earnings-body"><div className="earnings-total"><span>Итого начислено</span><strong>{rub(totalPay)}</strong></div><div className="progress-bar"><div className="progress-base" style={{ width: `${totalPay ? baseTotal / totalPay * 100 : 34}%` }} /><div className="progress-commission" style={{ width: `${totalPay ? commissionTotal / totalPay * 100 : 33}%` }} /><div className="progress-expense" style={{ width: `${totalPay ? expenseTotal / totalPay * 100 : 33}%` }} /></div><div className="legend-row"><div><span className="legend-dot base-dot" /><span>За смены</span><strong>{rub(baseTotal)}</strong></div><div><span className="legend-dot commission-dot" /><span>С продаж</span><strong>{rub(commissionTotal)}</strong></div><div><span className="legend-dot expense-dot" /><span>Расходы</span><strong>{rub(expenseTotal)}</strong></div></div></div></div>
              <div className="panel quick-panel"><div className="panel-head"><div><h2>Быстрые действия</h2><p>Всё необходимое под рукой</p></div></div><div className="quick-list"><button onClick={openSale}><div className="quick-icon orange"><Plus size={20} /></div><div><strong>Новая продажа</strong><span>Записать услугу и выручку</span></div><ArrowRight size={18} /></button><button onClick={openExpense}><div className="quick-icon teal"><Banknote size={19} /></div><div><strong>Новый расход</strong><span>Затраты из своего кармана — 100% к выплате</span></div><ArrowRight size={18} /></button><button onClick={openShift}><div className="quick-icon blue"><CalendarDays size={19} /></div><div><strong>Отметить смену</strong><span>Добавить рабочий день</span></div><ArrowRight size={18} /></button><button onClick={() => setTab(admin ? "team" : "archive")}><div className="quick-icon violet">{admin ? <UsersRound size={19} /> : <Archive size={19} />}</div><div><strong>{admin ? "Управление командой" : "История выплат"}</strong><span>{admin ? "Имена, логины и персональные ставки" : "Посмотреть архив начислений"}</span></div><ArrowRight size={18} /></button></div></div>
            </div>
            {admin && <div className="panel team-overview"><div className="panel-head"><div><h2>Команда</h2><p>Начисления по каждому сотруднику</p></div><button className="text-link" onClick={() => setTab("team")}>Все сотрудники <ArrowRight size={16} /></button></div><div className="team-mini-grid">{employeeStats.map((person, index) => <div className="team-mini" key={person.id}><div className={`person-avatar person-${index % 4}`}>{person.name[0]}</div><div className="team-mini-info"><EmployeeNameEditor employee={person} onRenamed={employeeRenamed} disabled={busy} variant="name" /><span>{person.shifts} смен · {person.sales} продаж · {person.expenses} расходов</span>{savedEmployeeId === person.id && <span className="name-saved-status" role="status"><Check size={13} /> Имя сохранено</span>}</div><strong className="team-mini-total">{rub(person.total)}</strong></div>)}</div></div>}
            <div className="panel table-panel"><div className="panel-head"><div><h2>Последние продажи</h2><p>Недавно добавленные записи</p></div><button className="text-link" onClick={() => setTab("sales")}>Все продажи <ArrowRight size={16} /></button></div><SalesTable sales={activeSales.slice(0, 5)} admin={!!admin} displayName={displayName} onDelete={id => { if (confirm("Удалить эту продажу?")) void action({ action: "deleteSale", id }, "Продажа удалена"); }} onEdit={editSale} costItems={data?.saleCosts} compact /></div>
          </>}

          {tab === "sales" && <div className="panel table-panel full-panel"><div className="panel-head"><div><h2>Журнал продаж <span className="count-tag">{filteredSales.length}</span></h2><p>Активные продажи до следующей выплаты, сгруппированные по датам</p></div><div className="search-row"><div className="search-box"><Search size={17} /><input placeholder="Поиск по услугам и сотрудникам..." value={search} onChange={event => setSearch(event.target.value)} /></div><div className="search-box date-search"><CalendarDays size={17} /><input type="date" value={dateFilter} aria-label="Поиск по дате" onChange={event => setDateFilter(event.target.value)} />{dateFilter && <button type="button" className="icon-button" title="Сбросить дату" onClick={() => setDateFilter("")}><X size={15} /></button>}</div></div></div>{salesByDate.length ? salesByDate.map(group => <div className="sales-date-group" key={group.date}><div className="sales-date-head"><div className="date-icon"><CalendarDays size={16} /></div><strong>{dateText(group.date)}</strong><span className="count-tag">{group.items.length}</span><span className="sales-date-total">Комиссия за день: {rub(group.items.reduce((sum, sale) => sum + salePay(sale), 0))}</span></div><SalesTable sales={group.items} admin={!!admin} displayName={displayName} onDelete={id => { if (confirm("Удалить эту продажу?")) void action({ action: "deleteSale", id }, "Продажа удалена"); }} onEdit={editSale} costItems={data?.saleCosts} /></div>) : <SalesTable sales={[]} admin={!!admin} displayName={displayName} onDelete={id => { if (confirm("Удалить эту продажу?")) void action({ action: "deleteSale", id }, "Продажа удалена"); }} onEdit={editSale} costItems={data?.saleCosts} />}<div className="table-summary"><span>Всего: {filteredSales.length} продаж</span><strong>Комиссия: {rub(filteredSales.reduce((sum, sale) => sum + salePay(sale), 0))}</strong></div></div>}

          {tab === "expenses" && <div className="panel table-panel full-panel"><div className="panel-head"><div><h2>Журнал расходов <span className="count-tag">{filteredExpenses.length}</span></h2><p>Затраты из своего кармана, сгруппированные по датам — 100% прибавляется к выплате. {admin ? "Администратор видит записи всех сотрудников." : "Вы видите только свои записи."}</p></div><div className="search-row"><div className="search-box"><Search size={17} /><input placeholder={admin ? "Поиск по описанию и сотрудникам..." : "Поиск по описанию..."} value={search} onChange={event => setSearch(event.target.value)} /></div><div className="search-box date-search"><CalendarDays size={17} /><input type="date" value={dateFilter} aria-label="Поиск по дате" onChange={event => setDateFilter(event.target.value)} />{dateFilter && <button type="button" className="icon-button" title="Сбросить дату" onClick={() => setDateFilter("")}><X size={15} /></button>}</div></div></div>{expensesByDate.length ? expensesByDate.map(group => <div className="sales-date-group" key={group.date}><div className="sales-date-head"><div className="date-icon"><Banknote size={16} /></div><strong>{dateText(group.date)}</strong><span className="count-tag">{group.items.length}</span><span className="sales-date-total">К возмещению за день: {rub(group.items.reduce((sum, expense) => sum + expense.amountCents, 0))}</span></div><div className="table-scroll"><table><thead><tr><th>Описание</th><th>Дата</th>{admin && <th>Сотрудник</th>}<th>Сумма расхода</th><th>К выплате</th><th></th></tr></thead><tbody>{group.items.map(expense => <tr key={expense.id}><td><div className="service-cell"><div className="service-icon"><Banknote size={17} /></div><strong>{expense.description}</strong></div></td><td>{dateText(expense.workDate)}</td>{admin && <td>{displayName(expense.employeeId)}</td>}<td>{rub(expense.amountCents)}</td><td className="earning-cell">+{rub(expense.amountCents)}</td><td><div className="row-actions">{admin && <button className="icon-button" title="Изменить расход" onClick={() => editExpense(expense)}><Pencil size={16} /></button>}<button className="icon-button danger-hover" title="Удалить расход" onClick={() => { if (confirm("Удалить этот расход?")) void action({ action: "deleteExpense", id: expense.id }, "Расход удалён"); }}><Trash2 size={16} /></button></div></td></tr>)}</tbody></table></div></div>) : <div className="table-scroll"><table><tbody><tr><td colSpan={admin ? 6 : 5}><Empty icon={Banknote} title="Расходов пока нет" text="Добавьте расход — его сумма полностью войдёт в выплату." action={openExpense} actionText="Добавить расход" /></td></tr></tbody></table></div>}<div className="table-summary"><span>Всего: {filteredExpenses.length} расходов</span><strong>К возмещению: {rub(filteredExpenses.reduce((sum, expense) => sum + expense.amountCents, 0))}</strong></div></div>}

          {tab === "companyExpenses" && <div className="panel table-panel full-panel"><div className="panel-head"><div><h2>Журнал расходов компании <span className="count-tag">{filteredCompanyExpenses.length}</span></h2><p>Расходы компании, сгруппированные по датам — 0% к выплате сотрудника. {admin ? "Администратор видит все записи." : "Вы видите только записи, добавленные вами."}</p></div><div className="search-row"><div className="search-box"><Search size={17} /><input placeholder={admin ? "Поиск по описанию и сотрудникам..." : "Поиск по описанию..."} value={search} onChange={event => setSearch(event.target.value)} /></div><div className="search-box date-search"><CalendarDays size={17} /><input type="date" value={dateFilter} aria-label="Поиск по дате" onChange={event => setDateFilter(event.target.value)} />{dateFilter && <button type="button" className="icon-button" title="Сбросить дату" onClick={() => setDateFilter("")}><X size={15} /></button>}</div></div></div>{companyExpensesByDate.length ? companyExpensesByDate.map(group => <div className="sales-date-group" key={group.date}><div className="sales-date-head"><div className="date-icon"><Building2 size={16} /></div><strong>{dateText(group.date)}</strong><span className="count-tag">{group.items.length}</span><span className="sales-date-total">Сумма за день: {rub(group.items.reduce((sum, expense) => sum + expense.amountCents, 0))}</span></div><div className="table-scroll"><table><thead><tr><th>Описание</th><th>Дата</th>{admin && <th>Сотрудник</th>}<th>Сумма расхода</th><th>К выплате</th><th></th></tr></thead><tbody>{group.items.map(expense => <tr key={expense.id}><td><div className="service-cell"><div className="service-icon"><Building2 size={17} /></div><strong>{expense.description}</strong></div></td><td>{dateText(expense.workDate)}</td>{admin && <td>{displayName(expense.employeeId)}</td>}<td>{rub(expense.amountCents)}</td><td className="muted-cell">0 ₽</td><td><div className="row-actions">{admin && <button className="icon-button" title="Изменить расход" onClick={() => editCompanyExpense(expense)}><Pencil size={16} /></button>}<button className="icon-button danger-hover" title="Удалить расход" onClick={() => { if (confirm("Удалить этот расход компании?")) void action({ action: "deleteCompanyExpense", id: expense.id }, "Расход компании удалён"); }}><Trash2 size={16} /></button></div></td></tr>)}</tbody></table></div></div>) : <div className="table-scroll"><table><tbody><tr><td colSpan={admin ? 6 : 5}><Empty icon={Building2} title="Расходов компании пока нет" text="Добавьте расход компании — его сумма не прибавляется к выплате сотрудника." action={openCompanyExpense} actionText="Добавить расход компании" /></td></tr></tbody></table></div>}<div className="table-summary"><span>Всего: {filteredCompanyExpenses.length} расходов</span><strong>Сумма: {rub(filteredCompanyExpenses.reduce((sum, expense) => sum + expense.amountCents, 0))}</strong></div></div>}

          {tab === "shifts" && <div className="panel table-panel full-panel"><div className="panel-head"><div><h2>Учёт рабочих дней <span className="count-tag">{activeShifts.length}</span></h2><p>Ставка сохраняется в каждой смене, поэтому прошлые записи не меняются сами</p></div></div><div className="table-scroll"><table><thead><tr><th>Дата</th>{admin && <th>Сотрудник</th>}<th>Фиксированная ставка</th><th>Продажи за день</th><th>Расходы за день</th><th>Итого за день</th><th></th></tr></thead><tbody>{activeShifts.length ? activeShifts.map(shift => { const daySales = activeSales.filter(sale => sale.employeeId === shift.employeeId && sale.workDate === shift.workDate); const dayExpenses = activeExpenses.filter(expense => expense.employeeId === shift.employeeId && expense.workDate === shift.workDate); const dayExpenseSum = dayExpenses.reduce((sum, expense) => sum + expense.amountCents, 0); return <tr key={shift.id}><td><div className="date-cell"><div className="date-icon"><CalendarDays size={16} /></div>{dateText(shift.workDate)}</div></td>{admin && <td>{displayName(shift.employeeId)}</td>}<td>{rub(shift.baseCents)}</td><td>{daySales.length} шт. · {rub(daySales.reduce((sum, sale) => sum + salePay(sale), 0))}</td><td>{dayExpenses.length ? `${dayExpenses.length} шт. · ${rub(dayExpenseSum)}` : "—"}</td><td className="bold-cell">{rub(shift.baseCents + daySales.reduce((sum, sale) => sum + salePay(sale), 0) + dayExpenseSum)}</td><td><div className="row-actions">{admin && <button className="icon-button" title="Изменить ставку" onClick={() => editShift(shift)}><Pencil size={16} /></button>}<button className="icon-button danger-hover" title="Удалить смену" onClick={() => { if (confirm("Удалить смену? Сначала нужно удалить все продажи и расходы за этот день.")) void action({ action: "deleteShift", id: shift.id }, "Смена удалена"); }}><Trash2 size={16} /></button></div></td></tr>; }) : <tr><td colSpan={admin ? 7 : 6}><Empty icon={CalendarDays} title="Смен пока нет" text="Добавьте рабочий день, чтобы начислить фиксированную ставку." action={openShift} actionText="Добавить смену" /></td></tr>}</tbody></table></div></div>}

          {tab === "team" && admin && <div className="employee-grid">{employeeStats.map((person, index) => { const rates = personRates(person); return <div className="employee-card" key={person.id} data-employee-id={person.id}><div className="employee-card-top"><div className={`person-avatar large person-${index % 4}`}>{person.name[0]}</div><div><h3>{person.name}</h3><span>@{person.username} · Сотрудник</span></div><div className="manage-actions"><button type="button" className="icon-button" title="Сменить пароль" aria-label={`Сменить пароль: ${person.name}`} onClick={() => openPassword(person.id)}><LockKeyhole size={17} /></button></div></div><div className="employee-profile-actions"><EmployeeNameEditor employee={person} onRenamed={employeeRenamed} disabled={busy} /><button type="button" className="profile-edit-button" disabled={busy} onClick={() => openEmployee(person)}><SlidersHorizontal size={14} />Логин и условия</button></div>{savedEmployeeId === person.id && <div className="name-saved-status" role="status"><Check size={13} /> Изменения сохранены</div>}<div className="terms-line"><span className={person.customTerms ? "terms-tag custom" : "terms-tag"}>{person.customTerms ? "Индивидуальные условия" : "Общие условия"}</span><span>{rub(rates.baseCents)} в день · {rates.commissionBps / 100}%</span></div><div className="employee-pay"><span>К выплате</span><strong>{rub(person.total)}</strong></div><div className="employee-metrics"><div><span>Смены</span><strong>{person.shifts} <small>· {rub(person.base)}</small></strong></div><div><span>Продажи</span><strong>{person.sales} <small>· {rub(person.commission)}</small></strong></div><div><span>Расходы</span><strong>{person.expenses} <small>· {rub(person.expenseSum)}</small></strong></div></div><div className="employee-actions"><button className="outline-button" onClick={() => { setSelected(person.id); setTab("sales"); }}>Посмотреть продажи</button><button className="dark-button" disabled={!person.total} onClick={() => openArchive(person.id)}>Выплатить <ArrowRight size={16} /></button></div></div>; })}<button className="add-employee-card" onClick={() => openEmployee()}><div><Plus size={24} /></div><strong>Добавить сотрудника</strong><span>Имя, логин, пароль и персональные условия</span></button></div>}

          {tab === "stats" && admin && (() => {
            const empId = statsEmployee;
            const rangeFrom = statsPreset === "all" ? "" : statsPreset === "custom" ? statsDateFrom : daysAgo(Number(statsPreset));
            const rangeTo = statsPreset === "all" ? "" : statsPreset === "custom" ? statsDateTo : today();
            const inRange = (date: string) => (!rangeFrom || date >= rangeFrom) && (!rangeTo || date <= rangeTo);
            const fSales = (empId ? data.sales.filter(sa => sa.employeeId === empId) : data.sales).filter(sa => inRange(sa.workDate));
            const fShifts = (empId ? data.shifts.filter(sh => sh.employeeId === empId) : data.shifts).filter(sh => inRange(sh.workDate));
            const fExpenses = (empId ? (data.expenses || []).filter(e => e.employeeId === empId) : (data.expenses || [])).filter(e => inRange(e.workDate));
            const fCompany = (empId ? (data.companyExpenses || []).filter(e => e.employeeId === empId) : (data.companyExpenses || [])).filter(e => inRange(e.workDate));
            const revenue = fSales.reduce((sum, sa) => sum + sa.revenueCents, 0);
            const cost = fSales.reduce((sum, sa) => sum + sa.costCents, 0);
            const profit = revenue - cost;
            const shiftPay = fShifts.reduce((sum, sh) => sum + sh.baseCents, 0);
            const commission = fSales.reduce((sum, sa) => sum + salePay(sa), 0);
            const personalExp = fExpenses.reduce((sum, e) => sum + e.amountCents, 0);
            const companyExp = fCompany.reduce((sum, e) => sum + e.amountCents, 0);
            // Полная зарплата сотрудников = ставки за смены + комиссия + возмещаемые расходы.
            const totalSalary = shiftPay + commission + personalExp;
            // Чистая прибыль = валовая прибыль − вся зарплата сотрудников − расходы компании.
            const netProfit = profit - totalSalary - companyExp;
            const perEmployee = people.map(person => {
              const ps = data.sales.filter(sa => sa.employeeId === person.id && inRange(sa.workDate));
              const psh = data.shifts.filter(sh => sh.employeeId === person.id && inRange(sh.workDate));
              const pe = (data.expenses || []).filter(e => e.employeeId === person.id && inRange(e.workDate));
              const pc = (data.companyExpenses || []).filter(e => e.employeeId === person.id && inRange(e.workDate));
              const empShiftPay = psh.reduce((sum, sh) => sum + sh.baseCents, 0);
              const empCommission = ps.reduce((sum, sa) => sum + salePay(sa), 0);
              const empPersonalExp = pe.reduce((sum, e) => sum + e.amountCents, 0);
              const empCompanyExp = pc.reduce((sum, e) => sum + e.amountCents, 0);
              return { ...person, sales: ps.length, shifts: psh.length, revenue: ps.reduce((sum, sa) => sum + sa.revenueCents, 0), cost: ps.reduce((sum, sa) => sum + sa.costCents, 0), profit: ps.reduce((sum, sa) => sum + Math.max(0, sa.revenueCents - sa.costCents), 0), shiftPay: empShiftPay, commission: empCommission, personalExp: empPersonalExp, companyExp: empCompanyExp, salary: empShiftPay + empCommission + empPersonalExp };
            });
            const presetClick = (preset: string) => { setStatsPreset(preset); if (preset !== "custom") { setStatsDateFrom(""); setStatsDateTo(""); } };
            const presets = [{ id: "all", label: "Всё время" }, { id: "7", label: "7 дней" }, { id: "14", label: "14 дней" }, { id: "30", label: "30 дней" }, { id: "90", label: "90 дней" }];
            return (<>
              <style>{`
.sf-card{background:#fff;border:1px solid #e9eeed;border-radius:14px;padding:16px 20px;margin-bottom:20px;box-shadow:0 1px 3px #0a202608}
.sf-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.sf-group{display:inline-flex;gap:6px;flex-wrap:wrap}
.sf-btn{display:inline-flex;align-items:center;gap:6px;padding:9px 16px;font-size:13px;font-weight:700;border-radius:9px;cursor:pointer;transition:all .15s;white-space:nowrap;border:2px solid #e2e8ea;background:#fff;color:#687781}
.sf-btn:hover{border-color:#f89168;color:#ed7447;background:#fff7f3}
.sf-btn.on{background:#fa8253;border-color:#fa8253;color:#fff;box-shadow:0 3px 10px #fa825340}
.sf-div{width:1px;height:32px;background:#e4eae8;flex:none}
.sf-sel{border:2px solid #e2e8ea;border-radius:9px;padding:9px 36px 9px 14px;font-size:13px;font-weight:600;color:#34424b;background:#fff;appearance:none;cursor:pointer;outline:none;transition:border-color .2s}
.sf-sel:focus{border-color:#f89168}
.sf-dates{display:flex;align-items:center;gap:10px;margin-top:14px;padding-top:14px;border-top:1px solid #eef2f0;flex-wrap:wrap}
.sf-df{display:flex;align-items:center;gap:7px}
.sf-df span{font-size:12px;font-weight:700;color:#849299}
.sf-di{border:2px solid #e2e8ea;border-radius:9px;padding:8px 12px;font-size:13px;color:#26353e;outline:none;transition:border-color .2s}
.sf-di:focus{border-color:#f89168}
.sf-dash{color:#c2cace;font-size:16px;font-weight:700}
.sf-info{margin-top:12px;font-size:13px;color:#92a0a6;display:flex;align-items:center;gap:6px}
.sf-info b{color:#1c2b35;font-weight:800;font-size:13px}
.sf-badge{display:inline-flex;align-items:center;gap:5px;background:#f0f5f3;color:#3a7d5f;font-size:12px;font-weight:700;padding:3px 10px;border-radius:20px}
@media(max-width:700px){.sf-top{flex-direction:column;align-items:stretch}.sf-group{justify-content:center}.sf-div{display:none}.sf-sel{width:100%}.sf-dates{flex-direction:column;align-items:stretch}.sf-df{width:100%}.sf-di{flex:1;width:100%}.sf-dash{display:none}}
`}</style>
              <div className="sf-card">
                <div className="sf-top">
                  <div className="sf-group">
                    {presets.map(preset => <button key={preset.id} type="button" className={`sf-btn${statsPreset === preset.id ? " on" : ""}`} onClick={() => presetClick(preset.id)}>{preset.label}</button>)}
                    <button type="button" className={`sf-btn${statsPreset === "custom" ? " on" : ""}`} onClick={() => presetClick("custom")}><CalendarDays size={15} /> Произвольно</button>
                  </div>
                  <div className="sf-div" />
                  <select className="sf-sel" value={empId} onChange={event => setStatsEmployee(Number(event.target.value))}><option value={0}>Все сотрудники</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
                </div>
                {statsPreset === "custom" && <div className="sf-dates">
                  <div className="sf-df"><span>от</span><input className="sf-di" type="date" value={statsDateFrom} max={statsDateTo || today()} onChange={event => setStatsDateFrom(event.target.value)} /></div>
                  <span className="sf-dash">—</span>
                  <div className="sf-df"><span>до</span><input className="sf-di" type="date" value={statsDateTo} min={statsDateFrom} max={today()} onChange={event => setStatsDateTo(event.target.value)} /></div>
                  {(statsDateFrom || statsDateTo) && <button type="button" className="icon-button" title="Сбросить даты" onClick={() => { setStatsDateFrom(""); setStatsDateTo(""); }}><X size={16} /></button>}
                </div>}
                <div className="sf-info"><CalendarDays size={14} /> Период: <b>{fmtRange(rangeFrom, rangeTo)}</b> <span className="sf-badge">{empId ? displayName(empId) : "Все сотрудники"}</span></div>
              </div>
              <div className="stats-grid">
                <div className="stat-card stat-featured"><div className="stat-top"><span>Выручка</span><div className="stat-icon"><TrendingUp size={21} /></div></div><div className="stat-value">{rub(revenue)}</div><div className="stat-footer">{fSales.length} {fSales.length === 1 ? "продажа" : "продаж"}</div></div>
                <div className="stat-card"><div className="stat-top"><span>Себестоимость</span><div className="stat-icon amber"><ReceiptText size={20} /></div></div><div className="stat-value">{rub(cost)}</div><div className="stat-footer">Затраты на запчасти и ремонт</div></div>
                <div className="stat-card"><div className="stat-top"><span>Прибыль (валовая)</span><div className="stat-icon green"><TrendingUp size={20} /></div></div><div className="stat-value">{rub(profit)}</div><div className="stat-footer">Выручка − себестоимость</div></div>
                <div className="stat-card"><div className="stat-top"><span>Ставки за смены</span><div className="stat-icon blue"><CalendarCheck2 size={20} /></div></div><div className="stat-value">{rub(shiftPay)}</div><div className="stat-footer">{fShifts.length} {fShifts.length === 1 ? "смена" : "смен"}</div></div>
                <div className="stat-card"><div className="stat-top"><span>Комиссия с продаж</span><div className="stat-icon purple"><Banknote size={20} /></div></div><div className="stat-value">{rub(commission)}</div><div className="stat-footer">Процент с прибыли продаж</div></div>
                <div className="stat-card"><div className="stat-top"><span>Расходы сотрудников</span><div className="stat-icon teal"><Wallet size={20} /></div></div><div className="stat-value">{rub(personalExp)}</div><div className="stat-footer">{fExpenses.length} {fExpenses.length === 1 ? "запись" : "записей"} · 100% возмещение</div></div>
                <div className="stat-card stat-featured"><div className="stat-top"><span>Зарплата сотрудников</span><div className="stat-icon"><Wallet size={21} /></div></div><div className="stat-value">{rub(totalSalary)}</div><div className="stat-footer">Смены + комиссия + расходы</div></div>
                <div className="stat-card"><div className="stat-top"><span>Расходы компании</span><div className="stat-icon blue"><Building2 size={20} /></div></div><div className="stat-value">{rub(companyExp)}</div><div className="stat-footer">{fCompany.length} {fCompany.length === 1 ? "запись" : "записей"}</div></div>
                <div className="stat-card stat-featured"><div className="stat-top"><span>Чистая прибыль</span><div className="stat-icon"><Sparkles size={21} /></div></div><div className="stat-value">{rub(netProfit)}</div><div className="stat-footer">Прибыль − зарплата − расходы компании</div></div>
              </div>
              {!empId && <div className="panel table-panel full-panel"><div className="panel-head"><div><h2>Разбивка по сотрудникам</h2><p>Выручка, зарплата и расходы каждого сотрудника за выбранный период</p></div></div><div className="table-scroll"><table><thead><tr><th>Сотрудник</th><th>Смены</th><th>Продажи</th><th>Выручка</th><th>Себестоимость</th><th>Ставки</th><th>Комиссия</th><th>Расходы</th><th className="bold-cell">Зарплата</th><th>Расх. компании</th></tr></thead><tbody>{perEmployee.map(person => <tr key={person.id}><td><strong>{person.name}</strong></td><td>{person.shifts}</td><td>{person.sales}</td><td>{rub(person.revenue)}</td><td>{rub(person.cost)}</td><td>{rub(person.shiftPay)}</td><td>{rub(person.commission)}</td><td>{rub(person.personalExp)}</td><td className="bold-cell">{rub(person.salary)}</td><td>{rub(person.companyExp)}</td></tr>)}</tbody></table></div></div>}
            </>);
          })()}

          {tab === "settings" && admin && <div className="settings-layout"><div className="panel settings-panel"><div className="panel-head"><div><h2>Общие условия оплаты</h2><p>Используются для сотрудников без индивидуальных ставок</p></div><div className="panel-icon"><SlidersHorizontal size={19} /></div></div><form onSubmit={event => { event.preventDefault(); void action({ action: "updateSettings", baseCents: toCents(base), commissionBps: toRateBps(rate) }, "Общие условия оплаты обновлены"); }}><div className="setting-field"><div className="setting-field-head"><div className="setting-field-icon amber"><Wallet size={19} /></div><div><strong>Фиксированная ставка</strong><p>Начисляется за каждый рабочий день</p></div></div><div className="input-suffix"><WheelNumberInput wheelStep={100} required value={base} onChange={setBase} /><span>₽ / день</span></div></div><div className="setting-field"><div className="setting-field-head"><div className="setting-field-icon green"><TrendingUp size={19} /></div><div><strong>Процент с прибыли</strong><p>Прибыль = выручка − себестоимость</p></div></div><div className="input-suffix"><WheelNumberInput wheelStep={5} max={100} required value={rate} onChange={setRate} /><span>%</span></div></div><div className="settings-save"><button className="primary-button" type="submit" disabled={busy}><Check size={17} /> Сохранить изменения</button></div></form></div><div className="settings-side"><div className="info-card"><div className="info-icon"><ShieldCheck size={21} /></div><h3>Общие и индивидуальные ставки</h3><p>Общие значения действуют по умолчанию. Если сотруднику заданы индивидуальные условия, новые смены и продажи сохраняют именно его ставки.</p><div className="formula">Зарплата = смены × ставка + ∑ (прибыль × %) + ∑ расходы</div></div><div className="info-card pale"><h3>Расходы сотрудников</h3><p>Каждый расход учитывается на 100%: его сумма целиком прибавляется к сумме выплаты и попадает в архив вместе с остальными начислениями.</p></div><div className="info-card pale"><h3>Изменение старых записей</h3><p>Изменение общих условий не переписывает прошлые записи. До выплаты администратор может вручную отредактировать конкретную активную продажу, расход или смену.</p></div></div></div>}

          {tab === "archive" && <div className="archive-list">{data.payouts.filter(payout => payoutVisible(payout.employeeId)).length ? data.payouts.filter(payout => payoutVisible(payout.employeeId)).map(payout => { const payoutExpenseCents = Math.max(0, payout.totalCents - payout.baseCents - payout.commissionCents); return <div className="panel payout-card" key={payout.id}><div className="payout-main"><div className="payout-icon"><Check size={21} /></div><div><div className="payout-label">Выплата #{payout.id} <span className="paid-tag">Выплачено</span></div><p>{admin ? `${displayName(payout.employeeId)} · ` : ""}{new Date(payout.paidAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })}</p></div><strong>{rub(payout.totalCents)}</strong></div><div className="payout-details"><span>{payout.shiftCount} смен · {rub(payout.baseCents)}</span><span>{payout.saleCount} продаж · {rub(payout.commissionCents)}</span>{payoutExpenseCents > 0 && <span>расходы · {rub(payoutExpenseCents)}</span>}</div><details><summary>Показать записи выплаты <ChevronDown size={15} /></summary><div className="payout-records">{data.shifts.filter(shift => shift.payoutId === payout.id).map(shift => <div key={`shift-${shift.id}`}><span>{dateText(shift.workDate)} · Смена</span><strong>{rub(shift.baseCents)}</strong></div>)}{data.sales.filter(sale => sale.payoutId === payout.id).map(sale => <div key={`sale-${sale.id}`}><span>{dateText(sale.workDate)} · {sale.service}</span><strong>+{rub(salePay(sale))}</strong></div>)}{(data.expenses || []).filter(expense => expense.payoutId === payout.id && expenseVisible(expense.employeeId)).map(expense => <div key={`expense-${expense.id}`}><span>{dateText(expense.workDate)} · Расход: {expense.description}</span><strong>+{rub(expense.amountCents)}</strong></div>)}</div></details></div>; }) : <div className="panel"><Empty icon={Archive} title="Архив пока пуст" text="После выплаты администратор сможет перенести начисления сюда." /></div>}</div>}
          <footer className="app-footer"><span>смена. © {new Date().getFullYear()}</span><span>Прозрачные начисления для вашей команды</span></footer>
        </main>
      </div>

      {modal && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setModal(null); }}><div className="modal-card"><div className="modal-top"><div><h2>{modalTitle[modal]}</h2><p>{modalText[modal]}</p></div><button className="icon-button" onClick={() => setModal(null)}><X size={20} /></button></div>{error && <div className="form-error">{error}</div>}
        {modal === "sale" && <form className="modal-form" onSubmit={submitSale}>{admin && !saleForm.id && <label>Сотрудник<div className="select-wrap full-select"><select value={saleForm.employeeId} onChange={event => { const employeeId = Number(event.target.value); const rates = personRates(people.find(person => person.id === employeeId)); setSaleForm({ ...saleForm, employeeId, rate: String(rates.commissionBps / 100) }); }}>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select><ChevronDown size={15} /></div></label>}{saleForm.id > 0 && <p className="modal-help">Сотрудник: <strong>{displayName(saleForm.employeeId)}</strong></p>}<label>Дата продажи<input type="date" required value={saleForm.workDate} onChange={event => setSaleForm({ ...saleForm, workDate: event.target.value })} /></label><label>Услуга или товар<input placeholder="Например, замена дисплея" maxLength={200} required value={saleForm.service} onChange={event => setSaleForm({ ...saleForm, service: event.target.value })} /></label><div className="form-grid"><label>Выручка, ₽<WheelNumberInput wheelStep={100} placeholder="0" required value={saleForm.revenue} onChange={value => setSaleForm({ ...saleForm, revenue: value })} /></label></div><div className="cost-items-section"><div className="cost-items-head"><strong>Себестоимость</strong><span>Затраты на ремонт и запчасти</span></div>{saleForm.costItems.map((item, i) => <div className="cost-item-row" key={i}><input placeholder="Например, дисплей" maxLength={200} value={item.title} onChange={event => { const costItems = [...saleForm.costItems]; costItems[i] = { ...costItems[i], title: event.target.value }; setSaleForm({ ...saleForm, costItems }); }} /><div className="input-suffix modal-input"><WheelNumberInput wheelStep={100} placeholder="0" value={item.amount} onChange={value => { const costItems = [...saleForm.costItems]; costItems[i] = { ...costItems[i], amount: value }; setSaleForm({ ...saleForm, costItems }); }} /><span>₽</span></div><button type="button" className="icon-button danger-hover" title="Удалить строку" onClick={() => setSaleForm({ ...saleForm, costItems: saleForm.costItems.filter((_, j) => j !== i) })}><X size={16} /></button></div>)}<button type="button" className="outline-button cost-add-btn" onClick={() => setSaleForm({ ...saleForm, costItems: [...saleForm.costItems, { title: "", amount: "" }] })}><Plus size={15} /> Добавить затрату</button><div className="calculation-preview cost-total-preview"><span>Итого себестоимость</span><strong>{rub(saleForm.costItems.reduce((sum, item) => sum + toCents(item.amount), 0))}</strong></div></div>{rateOpen ? <div className="form-grid rate-open-row"><label>Процент для этой продажи<div className="input-suffix modal-input"><WheelNumberInput wheelStep={5} max={100} required autoFocus value={saleForm.rate} onChange={value => setSaleForm({ ...saleForm, rate: value })} /><span>%</span></div></label><div className="rate-reset-wrap"><button type="button" className="outline-button rate-reset" title="Вернуть стандартную ставку" onClick={() => setSaleForm({ ...saleForm, rate: String(currentSaleRates.commissionBps / 100) })}><SlidersHorizontal size={14} /> Стандартная: {currentSaleRates.commissionBps / 100}%</button><button type="button" className="icon-button" title="Скрыть поле процента" onClick={() => setRateOpen(false)}><X size={15} /></button></div></div> : <button type="button" className="outline-button rate-toggle" onClick={() => setRateOpen(true)}><SlidersHorizontal size={14} /> Изменить процент выплаты (сейчас {saleForm.rate}%)</button>}<div className="calculation-preview"><span>{admin ? "Комиссия по этой записи" : "Ваш процент с этой продажи"}</span><strong>{rub(Math.round(Math.max(0, toCents(saleForm.revenue) - saleForm.costItems.reduce((sum, item) => sum + toCents(item.amount), 0)) * previewRate / 10000))}</strong></div><div className="modal-actions"><button type="button" className="outline-button" onClick={() => setModal(null)}>Отмена</button><button type="submit" className="primary-button" disabled={busy}>{saleForm.id ? "Сохранить изменения" : "Сохранить продажу"} <ArrowRight size={17} /></button></div></form>}
        {modal === "expense" && <form className="modal-form" onSubmit={submitExpense}>{admin && !expenseForm.id && <label>Сотрудник<div className="select-wrap full-select"><select value={expenseForm.employeeId} onChange={event => setExpenseForm({ ...expenseForm, employeeId: Number(event.target.value) })}>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select><ChevronDown size={15} /></div></label>}{expenseForm.id > 0 && <p className="modal-help">Сотрудник: <strong>{displayName(expenseForm.employeeId)}</strong></p>}<label>Дата расхода<input type="date" required value={expenseForm.workDate} onChange={event => setExpenseForm({ ...expenseForm, workDate: event.target.value })} /></label><label>Описание расхода<input placeholder="Например, покупка материалов" maxLength={200} required value={expenseForm.description} onChange={event => setExpenseForm({ ...expenseForm, description: event.target.value })} /></label><label>Сумма расхода<div className="input-suffix modal-input"><WheelNumberInput wheelStep={100} placeholder="0" required value={expenseForm.amount} onChange={value => setExpenseForm({ ...expenseForm, amount: value })} /><span>₽</span></div></label><div className="calculation-preview"><span>Будет прибавлено к выплате (100%)</span><strong>{rub(toCents(expenseForm.amount))}</strong></div><div className="modal-actions"><button type="button" className="outline-button" onClick={() => setModal(null)}>Отмена</button><button type="submit" className="primary-button" disabled={busy}>{expenseForm.id ? "Сохранить изменения" : "Сохранить расход"} <ArrowRight size={17} /></button></div></form>}
        {modal === "companyExpense" && <form className="modal-form" onSubmit={submitCompanyExpense}>{admin && !companyExpenseForm.id && <label>Сотрудник<div className="select-wrap full-select"><select value={companyExpenseForm.employeeId} onChange={event => setCompanyExpenseForm({ ...companyExpenseForm, employeeId: Number(event.target.value) })}>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select><ChevronDown size={15} /></div></label>}{companyExpenseForm.id > 0 && <p className="modal-help">Сотрудник: <strong>{displayName(companyExpenseForm.employeeId)}</strong></p>}<label>Дата расхода<input type="date" required value={companyExpenseForm.workDate} onChange={event => setCompanyExpenseForm({ ...companyExpenseForm, workDate: event.target.value })} /></label><label>Описание расхода<input placeholder="Например, аренда помещения" maxLength={200} required value={companyExpenseForm.description} onChange={event => setCompanyExpenseForm({ ...companyExpenseForm, description: event.target.value })} /></label><label>Сумма расхода<div className="input-suffix modal-input"><WheelNumberInput wheelStep={100} placeholder="0" required value={companyExpenseForm.amount} onChange={value => setCompanyExpenseForm({ ...companyExpenseForm, amount: value })} /><span>₽</span></div></label><div className="calculation-preview"><span>Прибавляется к выплате сотрудника</span><strong>0 ₽ (расход компании)</strong></div><div className="modal-actions"><button type="button" className="outline-button" onClick={() => setModal(null)}>Отмена</button><button type="submit" className="primary-button" disabled={busy}>{companyExpenseForm.id ? "Сохранить изменения" : "Сохранить расход"} <ArrowRight size={17} /></button></div></form>}
        {modal === "shift" && <form className="modal-form" onSubmit={submitShift}>{admin && !shiftForm.id && <label>Сотрудник<div className="select-wrap full-select"><select value={shiftForm.employeeId} onChange={event => { const employeeId = Number(event.target.value); const rates = personRates(people.find(person => person.id === employeeId)); setShiftForm({ ...shiftForm, employeeId, base: String(rates.baseCents / 100) }); }}>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select><ChevronDown size={15} /></div></label>}{shiftForm.id > 0 && <p className="modal-help">Сотрудник: <strong>{displayName(shiftForm.employeeId)}</strong></p>}<label>Дата смены<input type="date" required disabled={!!shiftForm.id} value={shiftForm.workDate} onChange={event => setShiftForm({ ...shiftForm, workDate: event.target.value })} /></label>{admin && <label>Фиксированная ставка за день<div className="input-suffix modal-input"><WheelNumberInput wheelStep={100} required value={shiftForm.base} onChange={value => setShiftForm({ ...shiftForm, base: value })} /><span>₽</span></div></label>}{!admin && <div className="calculation-preview"><span>Начислится за смену</span><strong>{rub(personRates(currentShiftPerson).baseCents)}</strong></div>}{admin && <div className="calculation-preview"><span>Начислится за смену</span><strong>{rub(effectiveShiftBase)}</strong></div>}<div className="modal-actions"><button type="button" className="outline-button" onClick={() => setModal(null)}>Отмена</button><button type="submit" className="primary-button" disabled={busy}>{shiftForm.id ? "Сохранить изменения" : "Добавить смену"} <ArrowRight size={17} /></button></div></form>}
        {modal === "employee" && <form className="modal-form" onSubmit={submitEmployee}>{employeeForm.id > 0 && <div className="edit-person-banner"><div className="person-avatar large person-0"><UserRound size={20} /></div><div><strong>{employeeForm.name || "Сотрудник"}</strong><span>Можно изменить имя, логин и условия оплаты</span></div></div>}<div className="form-grid"><label>Имя сотрудника<input required placeholder="Например, Иван" value={employeeForm.name} onChange={event => setEmployeeForm({ ...employeeForm, name: event.target.value })} /></label><label>Логин<input required placeholder="ivan" value={employeeForm.username} onChange={event => setEmployeeForm({ ...employeeForm, username: event.target.value })} /></label></div>{!employeeForm.id && <label>Пароль<input required minLength={6} type="text" placeholder="Минимум 6 символов" value={employeeForm.password} onChange={event => setEmployeeForm({ ...employeeForm, password: event.target.value })} /></label>}<label className="switch-row"><input type="checkbox" checked={employeeForm.useCustom} onChange={event => setEmployeeForm({ ...employeeForm, useCustom: event.target.checked, base: cleanMoney(employeeForm.useCustom ? null : people.find(person => person.id === employeeForm.id)?.baseCents ?? data.settings.baseCents), rate: cleanRate(employeeForm.useCustom ? null : people.find(person => person.id === employeeForm.id)?.commissionBps ?? data.settings.commissionBps) })} /><span><strong>Индивидуальные условия</strong><small>Иначе сотрудник будет работать по общим настройкам</small></span></label>{employeeForm.useCustom && <div className="form-grid custom-rates"><label>Ставка за день<div className="input-suffix modal-input"><WheelNumberInput wheelStep={100} required value={employeeForm.base} onChange={value => setEmployeeForm({ ...employeeForm, base: value })} /><span>₽</span></div></label><label>Процент с прибыли<div className="input-suffix modal-input"><WheelNumberInput wheelStep={5} max={100} required value={employeeForm.rate} onChange={value => setEmployeeForm({ ...employeeForm, rate: value })} /><span>%</span></div></label></div>}{employeeForm.id > 0 && <p className="modal-help">Пароль изменяется отдельной кнопкой с замком на карточке сотрудника.</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={() => setModal(null)}>Отмена</button><button type="submit" className="primary-button" disabled={busy}>{employeeForm.id ? "Сохранить сотрудника" : "Добавить сотрудника"}</button></div></form>}
        {modal === "password" && <form className="modal-form" onSubmit={event => { event.preventDefault(); void action({ action: "changePassword", userId: target, password: newPassword }, "Пароль изменён"); }}><p className="modal-help">Аккаунт: <strong>{(data.users.find(person => person.id === target) || people.find(person => person.id === target) || data.user).name}</strong></p><label>Новый пароль<input autoComplete="new-password" type="password" required minLength={6} placeholder="Минимум 6 символов" value={newPassword} onChange={event => setNewPassword(event.target.value)} /></label><div className="modal-actions"><button type="button" className="outline-button" onClick={() => setModal(null)}>Отмена</button><button type="submit" className="primary-button" disabled={busy}>Сохранить пароль</button></div></form>}
        {modal === "archive" && <div className="modal-form"><div className="archive-confirm"><div className="archive-confirm-icon"><Banknote size={26} /></div><span>Выплата сотруднику {displayName(target)}</span><strong>{rub(employeeStats.find(person => person.id === target)?.total || 0)}</strong><p>После подтверждения все текущие смены, продажи и расходы сотрудника перейдут в архив, а сумма к выплате обнулится. Это действие нельзя отменить.</p></div><div className="modal-actions"><button type="button" className="outline-button" onClick={() => setModal(null)}>Отмена</button><button className="primary-button" disabled={busy} onClick={() => void action({ action: "archive", employeeId: target }, "Выплата оформлена, начисления перенесены в архив")}>Подтвердить выплату <Check size={17} /></button></div></div>}
      </div></div>}
    </div>
  );
}

function Empty({ icon: Icon, title, text, action, actionText }: { icon: typeof Archive; title: string; text: string; action?: () => void; actionText?: string }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={26} /></div><h3>{title}</h3><p>{text}</p>{action && <button className="outline-button" onClick={action}><Plus size={16} />{actionText}</button>}</div>;
}
function SalesTable({ sales, admin, displayName, onDelete, onEdit, compact = false, costItems }: { sales: Sale[]; admin: boolean; displayName: (id: number) => string; onDelete: (id: number) => void; onEdit: (sale: Sale) => void; compact?: boolean; costItems?: SaleCost[] }) {
  return <div className="table-scroll"><table><thead><tr><th>Услуга</th><th>Дата</th>{admin && <th>Сотрудник</th>}<th>Выручка</th><th>Себестоимость</th><th>Прибыль</th><th>Ставка</th><th>Заработано</th><th></th></tr></thead><tbody>{sales.length ? sales.map(sale => <tr key={sale.id}><td><div className="service-cell"><div className="service-icon"><ReceiptText size={17} /></div><strong>{sale.service}</strong></div></td><td>{dateText(sale.workDate)}</td>{admin && <td>{displayName(sale.employeeId)}</td>}<td>{rub(sale.revenueCents)}</td><td>{(() => { const items = costItems?.filter(c => c.saleId === sale.id) ?? []; return items.length ? <details className="cost-breakdown"><summary>{rub(sale.costCents)}</summary><div className="cost-breakdown-list">{items.map(c => <div key={c.id}><span>{c.title}</span><strong>{rub(c.amountCents)}</strong></div>)}</div></details> : <>{rub(sale.costCents)}</>; })()}</td><td>{rub(Math.max(0, sale.revenueCents - sale.costCents))}</td><td><span className="rate-pill">{sale.commissionBps / 100}%</span></td><td className="earning-cell">+{rub(salePay(sale))}</td><td><div className="row-actions"><button className="icon-button" title="Изменить продажу" onClick={() => onEdit(sale)}><Pencil size={16} /></button><button className="icon-button danger-hover" title="Удалить продажу" onClick={() => onDelete(sale.id)}><Trash2 size={16} /></button></div></td></tr>) : <tr><td colSpan={admin ? 9 : 8}><Empty icon={ReceiptText} title="Продаж пока нет" text="Добавьте первую продажу — мы сразу рассчитаем заработок." /></td></tr>}</tbody></table>{compact && sales.length > 0 && <div className="table-mobile-hint">Прокрутите таблицу, чтобы увидеть все данные →</div>}</div>;
}
