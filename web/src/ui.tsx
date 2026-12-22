// Small form controls used across the interface.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, X } from 'lucide-react';
import { t } from './i18n.ts';

export function Row({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`row${wide ? ' wide' : ''}`}>
      <span className="row-label">{label}</span>
      <span className="row-control">{children}</span>
    </label>
  );
}

export function Section({ title, children, open: initial = true, extra, id }: { title: string; children: ReactNode; open?: boolean; extra?: ReactNode; id?: string }) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="section" id={id}>
      <header
        className="section-head"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(!open);
          }
        }}
      >
        <ChevronRight size={13} className={`caret${open ? ' open' : ''}`} aria-hidden />
        <span className="section-title">{title}</span>
        <span className="section-extra" onClick={(e) => e.stopPropagation()}>
          {extra}
        </span>
      </header>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

/** Text input that commits on blur or Enter, so typing does not create an undo step per key. */
export function TextInput({ value, onChange, placeholder, autoFocus, className, live }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; className?: string; live?: boolean }) {
  const [v, setV] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setV(value);
  }, [value]);
  const latest = useRef(value);
  latest.current = value;
  const commit = () => {
    if (v === value) return;
    onChange(v);
    // A text that was not accepted gives way to the old one
    setTimeout(() => !focused.current && setV(latest.current), 60);
  };
  return (
    <input
      className={`input ${className ?? ''}`}
      value={v}
      placeholder={placeholder}
      autoFocus={autoFocus}
      spellCheck={false}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onChange={(e) => {
        setV(e.target.value);
        // Live inputs (step forms) update their preview on every keystroke
        if (live) onChange(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(value);
          setTimeout(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}

/** Number input; empty means null when `nullable`. Commits on blur or Enter. */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  nullable,
  placeholder,
  suffix,
  live,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  nullable?: boolean;
  placeholder?: string;
  suffix?: string;
  /** Report valid numbers while typing (results update live) */
  live?: boolean;
}) {
  const show = (x: number | null) => (x === null ? '' : String(Number(x.toPrecision(10))));
  const [v, setV] = useState(show(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setV(show(value));
  }, [value]);
  // Text that is not a number (or out of range) is marked while typing
  const parsed = Number(v.trim().replace(',', '.').replace('−', '-'));
  const bad = v.trim() !== '' && (!Number.isFinite(parsed) || (min !== undefined && parsed < min) || (max !== undefined && parsed > max));
  const commit = () => {
    const s = v.trim().replace(',', '.').replace('−', '-');
    if (s === '') {
      if (nullable) {
        if (value !== null) onChange(null);
      } else setV(show(value));
      return;
    }
    let n = Number(s);
    if (!Number.isFinite(n)) {
      setV(show(value));
      return;
    }
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    setV(show(n));
    if (n !== value) onChange(n);
  };
  return (
    <span className="num">
      <input
        className={`input${bad ? ' bad' : ''}`}
        aria-invalid={bad}
        inputMode="decimal"
        value={v}
        placeholder={placeholder}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          commit();
        }}
        onChange={(e) => {
          setV(e.target.value);
          if (live) {
            const s = e.target.value.trim().replace(',', '.').replace('−', '-');
            const n = Number(s);
            if (s !== '' && Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max) && n !== value) onChange(n);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && step) {
            e.preventDefault();
            const base = Number(v) || 0;
            let n = Math.round((base + (e.key === 'ArrowUp' ? step : -step)) * 1e6) / 1e6;
            if (min !== undefined) n = Math.max(min, n);
            if (max !== undefined) n = Math.min(max, n);
            setV(show(n));
            onChange(n);
          }
        }}
      />
      {suffix && <span className="suffix">{suffix}</span>}
    </span>
  );
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <span className="segmented" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

// Okabe–Ito (colour-blind safe) plus neutral greys
const SWATCHES = ['#0072B2', '#D55E00', '#009E73', '#E69F00', '#56B4E9', '#CC79A7', '#F0E442', '#000000', '#555555', '#999999'];

export function ColorInput({ value, auto, onChange }: { value: string | null; auto: string; onChange: (v: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    window.addEventListener('mousedown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const shown = value ?? auto;
  const [hex, setHex] = useState(shown);
  useEffect(() => setHex(shown), [shown]);
  return (
    <span className="color" ref={ref}>
      <button type="button" className="swatch-btn" onClick={() => setOpen(!open)} aria-label={`${t('color')}: ${value ?? t('auto')}`}>
        <span className="swatch" style={{ background: shown }} />
        <span>{value ? value.toUpperCase() : t('auto')}</span>
      </button>
      {open &&
        createPortal(
        <span className="color-pop" ref={pop} style={{ position: 'fixed', ...(ref.current ? floatPos(ref.current.getBoundingClientRect(), 216, 150, 'right') : {}) }}>
          <button type="button" className={`chip auto${value === null ? ' on' : ''}`} onClick={() => (onChange(null), setOpen(false))}>
            {t('auto')}
          </button>
          <span className="swatches">
            {SWATCHES.map((c) => (
              <button type="button" key={c} className={`sw${value === c ? ' on' : ''}`} style={{ background: c }} onClick={() => (onChange(c), setOpen(false))} aria-label={c} />
            ))}
          </span>
          <span className="hex-row">
            <input type="color" value={shown} onChange={(e) => onChange(e.target.value.toUpperCase())} aria-label={t('color')} />
            <input
              className="input mono"
              value={hex}
              aria-label={t('hexColor')}
              spellCheck={false}
              onChange={(e) => setHex(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const v = hex.trim().replace(/^([0-9a-f]{6})$/i, '#$1');
                  if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toUpperCase());
                  setOpen(false);
                }
              }}
            />
          </span>
        </span>,
          document.body,
        )}
    </span>
  );
}

export function Modal({ title, onClose, children, footer, width = 520, bodyClass = '' }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; bodyClass?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('close')}>
            <X size={16} />
          </button>
        </header>
        <div className={`modal-body ${bodyClass}`}>{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Confirm({ title, body, danger, onConfirm, onClose }: { title: string; body?: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={400}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} autoFocus={danger}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'danger' : 'primary'}`}
            autoFocus={!danger}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {danger ? t('delete') : t('confirm')}
          </button>
        </>
      }
    >
      <p className="muted">{body ?? t('undoHint')}</p>
    </Modal>
  );
}

// ---------- Toasts ----------

export interface ToastItem {
  id: number;
  text: string;
  kind?: 'error' | 'info';
  action?: { label: string; run: () => void };
}
let toastId = 0;
const toastListeners = new Set<(t: ToastItem[]) => void>();
let toasts: ToastItem[] = [];
export function toast(text: string, kind: 'error' | 'info' = 'info', action?: ToastItem['action']) {
  if (toasts.some((x) => x.text === text && !action)) return;
  const item = { id: ++toastId, text, kind, action };
  toasts = [...toasts, item].slice(-4);
  toastListeners.forEach((f) => f(toasts));
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== item.id);
    toastListeners.forEach((f) => f(toasts));
  }, kind === 'error' ? 8000 : 5000);
}
/** Messages about what was just done are out of place on the next page. */
export function clearToasts() {
  toasts = toasts.filter((x) => x.kind === 'error' || x.action);
  toastListeners.forEach((f) => f(toasts));
}
export function Toasts() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    toastListeners.add(setItems);
    return () => void toastListeners.delete(setItems);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((x) => (
        <div key={x.id} className={`toast ${x.kind ?? ''}`}>
          <span>{x.text}</span>
          {x.action && (
            <button type="button" className="link" onClick={x.action.run}>
              {x.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------- Menu ----------

/** Position for a floating layer below an anchor, kept inside the window. */
function floatPos(anchor: DOMRect, w: number, h: number, align: 'left' | 'right' = 'left') {
  let x = align === 'left' ? anchor.left : anchor.right - w;
  let y = anchor.bottom + 4;
  x = Math.max(8, Math.min(x, window.innerWidth - w - 8));
  if (y + h > window.innerHeight - 8) y = Math.max(8, anchor.top - h - 4);
  return { left: x, top: y };
}

export function Menu({ trigger, items, align = 'left' }: { trigger: (open: () => void) => ReactNode; items: { label: string; icon?: ReactNode; run: () => void; danger?: boolean }[]; align?: 'left' | 'right' }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!anchor) return;
    const close = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setAnchor(null);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setAnchor(null);
    const away = () => setAnchor(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    window.addEventListener('resize', away);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', away);
    };
  }, [anchor]);
  useEffect(() => {
    if (anchor && menu.current) {
      setPos(floatPos(anchor, menu.current.offsetWidth, menu.current.offsetHeight, align));
      (menu.current.querySelector('button') as HTMLButtonElement | null)?.focus();
    }
  }, [anchor, align]);
  const onMenuKey = (e: React.KeyboardEvent) => {
    const btns = [...(menu.current?.querySelectorAll('button') ?? [])] as HTMLButtonElement[];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') (e.preventDefault(), btns[(i + 1) % btns.length]?.focus());
    else if (e.key === 'ArrowUp') (e.preventDefault(), btns[(i - 1 + btns.length) % btns.length]?.focus());
    else if (e.key === 'Tab' || e.key === 'Escape') {
      e.preventDefault();
      setAnchor(null);
      (wrap.current?.querySelector('button') as HTMLButtonElement | null)?.focus();
    }
  };
  return (
    <span className="menu-wrap" ref={wrap}>
      {trigger(() => {
        if (anchor) return setAnchor(null);
        setPos(null);
        setAnchor((wrap.current?.firstElementChild ?? wrap.current)!.getBoundingClientRect());
      })}
      {anchor &&
        createPortal(
          <span className="menu" role="menu" ref={menu} onKeyDown={onMenuKey} style={{ position: 'fixed', left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>
            {items.map((it, i) => (
              <button
                key={i}
                type="button"
                role="menuitem"
                className={`menu-item${it.danger ? ' danger' : ''}`}
                onClick={() => {
                  setAnchor(null);
                  it.run();
                }}
              >
                {it.icon}
                <span>{it.label}</span>
              </button>
            ))}
          </span>,
          document.body,
        )}
    </span>
  );
}
