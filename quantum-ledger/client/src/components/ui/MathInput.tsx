import { useState, useEffect, useRef } from 'react';
import { evalMath } from '@/lib/evalMath';
import { isNumber } from '@/lib/formProblem';

/**
 * Returns true when the string contains an arithmetic operator
 * (not just a leading minus sign on a plain negative number).
 */
function hasMathOp(s: string): boolean {
  return /[+*/xX×]/.test(s) || /\d-/.test(s);
}

type InputHTMLProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'>;

interface MathInputProps extends InputHTMLProps {
  value: string;
  onChange: (e: { target: { value: string } }) => void;
}

/**
 * Drop-in replacement for `<input type="number">` that evaluates arithmetic
 * expressions (e.g. "6*57000", "100+50", "1000000/4"), and shows the result on blur or Enter/Tab.
 * Shows a live "= N" preview while typing.
 * Text that isn't a number is marked, stops a <form> from being sent, and reaches the parent as typed.
 */
export function MathInput({ value, onChange, className, ...rest }: MathInputProps) {
  const [raw, setRaw] = useState(value);
  const [preview, setPreview] = useState<number | null>(null);
  const lastReported = useRef(value);
  const input = useRef<HTMLInputElement>(null);
  const [left, setLeft] = useState(false);

  const invalid = raw.trim() !== '' && !isNumber(raw) && evalMath(raw) === null;
  useEffect(() => {
    input.current?.setCustomValidity(invalid ? 'Enter a number, or a sum such as 6*57000.' : '');
  }, [invalid]);

  // Sync when the parent resets the field (e.g. form clear after submit)
  useEffect(() => {
    if (value !== lastReported.current) {
      setRaw(value);
      setPreview(null);
      lastReported.current = value;
    }
  }, [value]);

  /** What a sum, or a number with thousands separators, comes to. Null for anything else. */
  const evaluate = (expr: string) => (hasMathOp(expr) || expr.includes(',') ? evalMath(expr) : null);

  /** Replace a finished sum with its result. */
  const commit = (expr: string) => {
    const result = evaluate(expr);
    if (result !== null) setRaw(String(result));
    setPreview(null);
  };

  // The parent hears the result while the user types, so it is up to date before the field is left.
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    const result = evaluate(v);
    setRaw(v);
    setPreview(result);
    lastReported.current = result === null ? v : String(result);
    onChange({ target: { value: lastReported.current } });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'Enter' || e.key === 'Tab') && hasMathOp(raw)) {
      // Don't prevent Tab's normal focus movement — we'll commit and let it propagate
      commit(raw);
    }
  };

  const handleBlur = () => { setLeft(true); commit(raw); };

  const showPreview = preview !== null && hasMathOp(raw);

  return (
    <div className={`relative ${className ?? ''}`}>
      <input
        {...rest}
        ref={input}
        aria-invalid={invalid && left ? true : undefined}
        title={invalid ? 'Enter a number, or a sum such as 6*57000' : rest.title}
        type="text"
        inputMode="decimal"
        value={raw}
        onChange={handleChange}
        onFocus={() => setLeft(false)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        style={showPreview ? { paddingRight: '4.5rem' } : undefined}
      />
      {showPreview && (
        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-emerald-400 pointer-events-none font-mono select-none">
          ={preview.toLocaleString()}
        </span>
      )}
    </div>
  );
}
