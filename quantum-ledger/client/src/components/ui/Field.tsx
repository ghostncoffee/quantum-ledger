interface FieldProps {
  label: string;
  hint?: string;
  children: React.ReactNode;
}

/** A labelled form control. Wraps the control, so clicking the label focuses it. */
export function Field({ label, hint, children }: FieldProps) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-slate-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}
