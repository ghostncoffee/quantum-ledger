import { execFile } from 'child_process';
import path from 'path';

/** How a spreadsheet on this computer splits columns and writes numbers. */
export interface CsvFormat { separator: ',' | ';'; decimal: ',' | '.' }

type Cell = string | number | null | undefined;

// A cell that starts like this would run as a formula, for example a run named "=1+1".
// The wide signs do the same in some languages.
const FORMULA = /^\s*[=+\-@|%＝＋－＠]/;

function cell(value: Cell, { decimal }: CsvFormat): string {
  if (value == null) return '';
  if (typeof value === 'number') return String(Math.round(value * 100) / 100).replace('.', decimal);
  const text = FORMULA.test(value) ? `'${value}` : value;
  return /[",;\t\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: Cell[][], format: CsvFormat): string {
  // Without the mark at the start, Excel garbles letters such as é.
  return '\uFEFF' + rows.map(r => r.map(c => cell(c, format)).join(format.separator) + '\r\n').join('');
}

/** Reads the two signs from `reg query "HKCU\Control Panel\International"`. */
export function parseRegional(output: string): CsvFormat | null {
  const value = (name: string) => output.match(new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(\\S+)\\s*$`, 'mi'))?.[1];
  const decimal = value('sDecimal');
  if (!decimal) return null;
  // With a decimal comma, a comma can't split the columns as well.
  return decimal === ',' ? { separator: ';', decimal: ',' } : { separator: value('sList') === ';' ? ';' : ',', decimal: '.' };
}

/** The format for a region, such as nl-NL. */
export function formatFor(locale?: string): CsvFormat {
  let sample = '1.5';
  try { sample = new Intl.NumberFormat(locale).format(1.5); } catch { /* not a locale */ }
  return sample.includes(',') ? { separator: ';', decimal: ',' } : { separator: ',', decimal: '.' };
}

/**
 * Excel follows the computer's regional settings, not its language: English Windows in the
 * Netherlands expects semicolons. On Windows the signs can also be changed one by one.
 */
export async function computerFormat(): Promise<CsvFormat> {
  if (process.platform === 'win32') {
    const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    const output = await new Promise<string>(resolve => execFile(
      reg, ['query', 'HKCU\\Control Panel\\International'], { windowsHide: true, timeout: 3000 },
      (_err, stdout) => resolve(stdout ?? '')));
    const format = parseRegional(output);
    if (format) return format;
  }
  return formatFor(process.env.SYSTEM_LOCALE); // set by electron/main.js
}
