"use client";

export const sessionExpiredEvent = "smena:session-expired";
export const sessionStorageKey = "smena.session.v3";
let memoryToken: string | null = null;
const validToken = (token: unknown): token is string => typeof token === "string" && /^[a-f0-9]{64}$/.test(token);

type AppBody<T> = {
  ok?: boolean;
  authenticated?: boolean;
  data?: T;
  employee?: { id: number; name: string };
  sessionToken?: string;
  error?: string;
};

function readSessionToken() {
  if (memoryToken) return memoryToken;
  if (typeof window === "undefined") return null;
  try {
    const stored = window.sessionStorage.getItem(sessionStorageKey);
    if (validToken(stored)) memoryToken = stored;
  } catch {
    // When storage is unavailable, keep the session only in this tab's memory.
  }
  return memoryToken;
}

function rememberSessionToken(token: string) {
  memoryToken = token;
  try { window.sessionStorage.setItem(sessionStorageKey, token); } catch { /* Use the in-memory session. */ }
}

export function clearBrowserSession() {
  memoryToken = null;
  if (typeof window === "undefined") return;
  try { window.sessionStorage.removeItem(sessionStorageKey); } catch { /* Storage may be disabled. */ }
}

export async function appRequest<T>(payload?: Record<string, unknown>): Promise<{ response: Response; body: AppBody<T> }> {
  const tokenAtStart = readSessionToken();
  // A JSON-body fallback works even when an embedding proxy strips both
  // cookies and Authorization. The server validates and can revoke the token.
  const requestBody = payload
    ? { ...payload, ...(tokenAtStart ? { __session: tokenAtStart } : {}) }
    : tokenAtStart ? { action: "session", __session: tokenAtStart } : undefined;
  const headers = new Headers();
  if (requestBody) headers.set("Content-Type", "application/json");
  if (tokenAtStart) {
    headers.set("Authorization", `Bearer ${tokenAtStart}`);
    headers.set("X-Smena-Session", tokenAtStart);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let response: Response;
  try {
    response = await fetch("/api/app", {
      method: requestBody ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers,
      ...(requestBody ? { body: JSON.stringify(requestBody) } : {}),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new Error("Сервер не ответил. Проверьте подключение и попробуйте снова.");
    throw new Error("Не удалось связаться с сервером. Проверьте подключение и попробуйте снова.");
  } finally {
    clearTimeout(timer);
  }
  const body = await response.json().catch(() => ({ error: "Сервер вернул некорректный ответ. Попробуйте ещё раз." })) as AppBody<T>;

  if (response.ok && payload?.action === "login" && !validToken(body.sessionToken)) {
    throw new Error("Сервер не подтвердил сессию. Обновите страницу и повторите вход.");
  }
  if (response.ok && validToken(body.sessionToken) && (payload?.action === "login" || readSessionToken() === tokenAtStart)) {
    rememberSessionToken(body.sessionToken);
  }
  if (response.ok && payload?.action === "logout" && readSessionToken() === tokenAtStart) clearBrowserSession();

  const sessionLost = payload?.action !== "login" && payload?.action !== "logout" &&
    (response.status === 401 || (body.authenticated === false && Boolean(tokenAtStart)));
  if (sessionLost && readSessionToken() === tokenAtStart) {
    clearBrowserSession();
    if (typeof window !== "undefined") window.dispatchEvent(new Event(sessionExpiredEvent));
  }
  return { response, body };
}
