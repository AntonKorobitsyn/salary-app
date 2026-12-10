"use client";

import { useState, type FormEvent } from "react";
import { Check, Pencil, X } from "lucide-react";
import { appRequest } from "@/lib/api-client";

type Props = {
  employee: { id: number; name: string };
  onRenamed: (id: number, name: string) => void;
  disabled?: boolean;
  variant?: "text" | "name";
};

export function EmployeeNameEditor({ employee, onRenamed, disabled = false, variant = "text" }: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(employee.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const titleId = `rename-title-${employee.id}`;
  const inputId = `rename-input-${employee.id}`;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const newName = name.trim();
    if (!newName) { setError("Введите имя сотрудника"); return; }
    setSaving(true);
    setError("");
    try {
      const { response, body: result } = await appRequest<never>({
        action: "renameEmployee", id: employee.id, name: newName,
      });
      if (!response.ok || !result.ok) throw new Error(result.error || "Не удалось изменить имя сотрудника");
      const updated = result.employee;
      if (!updated || updated.id !== employee.id || updated.name !== newName) throw new Error("Не удалось подтвердить сохранение имени. Попробуйте ещё раз.");
      onRenamed(employee.id, updated.name);
      setOpen(false);
    } catch (saveError) {
      setError(saveError instanceof Error && saveError.name !== "TimeoutError" ? saveError.message : "Сервер не ответил. Проверьте соединение и попробуйте ещё раз.");
    } finally { setSaving(false); }
  }

  return <>
    <button
      type="button"
      className={variant === "name" ? "team-name-button" : "profile-edit-button"}
      disabled={disabled}
      aria-label={variant === "name" ? `Изменить имя: ${employee.name}` : "Изменить имя"}
      onClick={() => { setName(employee.name); setError(""); setOpen(true); }}
    >
      {variant === "name" ? <>{employee.name}<Pencil size={12} /></> : <><Pencil size={14} />Изменить имя</>}
    </button>
    {open && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) setOpen(false); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={event => { if (event.key === "Escape" && !saving) setOpen(false); }}>
        <div className="modal-top">
          <div><h2 id={titleId}>Изменить имя сотрудника</h2><p>Новое имя появится во всех разделах сервиса.</p></div>
          <button type="button" className="icon-button" aria-label="Закрыть" disabled={saving} onClick={() => setOpen(false)}><X size={20} /></button>
        </div>
        <form className="modal-form" onSubmit={save}>
          <label htmlFor={inputId}>Имя сотрудника</label>
          <input id={inputId} className="rename-name-input" autoFocus required maxLength={100} autoComplete="off" value={name} disabled={saving} onChange={event => setName(event.target.value)} />
          <p className="rename-note">Логин, пароль, продажи и условия оплаты останутся прежними.</p>
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="outline-button" disabled={saving} onClick={() => setOpen(false)}>Отмена</button>
            <button type="submit" className="primary-button" disabled={saving}><Check size={17} />{saving ? "Сохраняем..." : "Сохранить имя"}</button>
          </div>
        </form>
      </section>
    </div>}
  </>;
}
