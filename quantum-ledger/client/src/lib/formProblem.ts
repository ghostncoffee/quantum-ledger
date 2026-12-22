type Value = string | number | null | undefined;
type Fields = Record<string, Value>;

interface FormFields {
  /** Must be filled in. */
  text?: Fields;
  /** Must be a number above zero. */
  amount?: Fields;
  /** Must be a number. Zero is fine. */
  number?: Fields;
  /** May be left empty, but must be a number otherwise. */
  optional?: Fields;
}

const isBlank = (v: Value) => v == null || String(v).trim() === '';
export const isNumber = (v: Value) => !isBlank(v) && Number.isFinite(Number(v));

function list(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What stops a form from being sent, or null when nothing does.
 * The keys are the field names as the user should read them, e.g. `{ text: { material: form.material } }`.
 */
export function formProblem({ text = {}, amount = {}, number = {}, optional = {} }: FormFields): string | null {
  const names = (fields: Fields, bad: (v: Value) => boolean) => Object.keys(fields).filter(k => bad(fields[k]));

  const missing = names({ ...text, ...amount, ...number }, isBlank);
  if (missing.length) return `Fill in the ${list(missing)}.`;

  const invalid = names({ ...amount, ...number, ...optional }, v => !isBlank(v) && !isNumber(v));
  if (invalid.length) return `${sentence(list(invalid))} must be ${invalid.length > 1 ? 'numbers' : 'a number'}.`;

  const tooLow = names(amount, v => Number(v) <= 0);
  if (tooLow.length) return `${sentence(list(tooLow))} must be more than 0.`;

  return null;
}
