// Date fields that show and accept DD/MM/YYYY (and DD/MM/YYYY HH:mm) on every computer and phone. The browser's own date field follows
// the computer's language settings (2026-12-17 on one, 12/17/2026 on another), so it is not used for the text: a text field takes what
// is typed, and the calendar button opens the browser's own picker (a hidden native field under the button) to choose with the mouse
// or finger. The VALUE is unchanged for the screens: 'yyyy-mm-dd' (or 'yyyy-mm-ddTHH:mm'), '' while the text is empty or incomplete,
// exactly like the native field gives. min / max are shown as invalid, not refused, as the native field does; the screens check them.
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { Calendar } from 'lucide-react';
import { DATE_PLACEHOLDER, DATETIME_PLACEHOLDER, fmtDate, fmtDateTime, maskDate, parseDate, parseDateTime } from '../lib/dates';

type Common = {
  value: string | null | undefined;
  onChange: (value: string) => void;
  min?: string; max?: string;
  sm?: boolean; disabled?: boolean; required?: boolean; autoFocus?: boolean; readOnly?: boolean;
  id?: string; name?: string; className?: string; style?: CSSProperties; placeholder?: string;
  'aria-label'?: string; 'aria-labelledby'?: string; 'aria-invalid'?: boolean | 'true' | 'false'; 'aria-describedby'?: string;
  'data-testid'?: string;
  onBlur?: () => void;
};

function useDateText(value: string, time: boolean) {
  const show = (v: string) => (time ? fmtDateTime(v) : fmtDate(v));
  const [text, setText] = useState(() => show(value));
  const emitted = useRef(value);
  // a value set from outside (a reset, a preset, the picker) replaces the text; our own emission while typing does not
  useEffect(() => {
    if (value !== emitted.current) { emitted.current = value; setText(show(value)); }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return { text, setText, emitted };
}

function Field({ time, value: raw, onChange, min, max, sm, disabled, required, autoFocus, readOnly, id, name, className, style, placeholder, onBlur, ...aria }: Common & { time: boolean }) {
  const value = raw ?? '';
  const { text, setText, emitted } = useDateText(value, time);
  const native = useRef<HTMLInputElement>(null);
  const hint = useId();
  const parse = time ? parseDateTime : parseDate;
  const parsed = parse(text);
  const outOfRange = !!parsed && ((!!min && parsed < min) || (!!max && parsed > max));
  const incomplete = text.trim() !== '' && !parsed;
  const emit = (v: string) => { emitted.current = v; if (v !== value) onChange(v); };
  const typed = (next: string) => {
    const t = maskDate(next, text, time);
    setText(t);
    emit(parse(t) ?? '');
  };
  const picked = (v: string) => {        // from the browser's picker: always a complete value (or '' when cleared)
    const val = time ? v.slice(0, 16) : v;
    emitted.current = val;
    setText(time ? fmtDateTime(val) : fmtDate(val));
    if (val !== value) onChange(val);
  };
  const open = () => {
    const el = native.current;
    if (!el || disabled || readOnly) return;
    try { (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* the tap on the field itself opens it */ }
  };
  const invalid = aria['aria-invalid'] === true || aria['aria-invalid'] === 'true' || incomplete || outOfRange;
  return (
    <span className={['date-in', sm ? 'sm' : '', disabled ? 'disabled' : '', className ?? ''].filter(Boolean).join(' ')} style={style}>
      <input
        id={id} name={name} type="text" inputMode="numeric" autoComplete="off" spellCheck={false}
        className={['input', sm ? 'sm' : '', invalid ? 'bad' : ''].filter(Boolean).join(' ')}
        value={text} placeholder={placeholder ?? (time ? DATETIME_PLACEHOLDER : DATE_PLACEHOLDER)} maxLength={time ? 19 : 10}
        disabled={disabled} readOnly={readOnly} required={required} autoFocus={autoFocus}
        aria-label={aria['aria-label']} aria-labelledby={aria['aria-labelledby']} aria-invalid={invalid || undefined}
        aria-describedby={[aria['aria-describedby'], incomplete || outOfRange ? hint : ''].filter(Boolean).join(' ') || undefined}
        data-testid={aria['data-testid']}
        onChange={(e) => typed(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); open(); } }}
        onBlur={() => {
          if (parsed) setText(time ? fmtDateTime(parsed) : fmtDate(parsed));
          else if (value) { emitted.current = value; setText(time ? fmtDateTime(value) : fmtDate(value)); }   // half-typed but the screen kept its date: show that date again
          onBlur?.();
        }}
      />
      <span className="date-in-btn" aria-hidden="true" title={time ? DATETIME_PLACEHOLDER : DATE_PLACEHOLDER}>
        <Calendar size={sm ? 14 : 16} />
        <input
          ref={native} type={time ? 'datetime-local' : 'date'} tabIndex={-1} className="date-in-native"
          value={parsed ?? ''} min={min || undefined} max={max || undefined} disabled={disabled || readOnly}
          onClick={open} onChange={(e) => picked(e.target.value)}
        />
      </span>
      {(incomplete || outOfRange) && <span id={hint} className="sr-only">{incomplete ? (time ? DATETIME_PLACEHOLDER : DATE_PLACEHOLDER) : `${min ? fmtDate(min) : ''}–${max ? fmtDate(max) : ''}`}</span>}
    </span>
  );
}

/** A day, shown and typed as DD/MM/YYYY; value 'yyyy-mm-dd' ('' while empty or incomplete). */
export function DateInput(p: Common) { return <Field {...p} time={false} />; }
/** A wall-clock date and time, shown and typed as DD/MM/YYYY HH:mm; value 'yyyy-mm-ddTHH:mm' ('' while empty or incomplete). */
export function DateTimeInput(p: Common) { return <Field {...p} time />; }
