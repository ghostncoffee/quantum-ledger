/**
 * Works out a sum such as "6*57000" or "(100+50)/2". Supports + - * / x X × and parentheses,
 * and ignores commas. Returns null when it isn't a sum or has no finite result.
 *
 * Parsed by hand, because the app's Content-Security-Policy blocks eval() and new Function().
 */
export function evalMath(expr: string): number | null {
  const text = expr.replace(/[xX×]/g, '*').replace(/[,\s]/g, '');
  let pos = 0;

  // Each step returns NaN when the text doesn't fit, which carries through to the result.
  const value = (): number => {
    if (text[pos] === '-') { pos++; return -value(); }
    if (text[pos] === '+') { pos++; return value(); }
    if (text[pos] === '(') {
      pos++;
      const inner = sum();
      return text[pos++] === ')' ? inner : NaN;
    }
    const digits = /^(\d+\.?\d*|\.\d+)/.exec(text.slice(pos))?.[0];
    if (!digits) return NaN;
    pos += digits.length;
    return Number(digits);
  };
  const product = (): number => {
    let result = value();
    while (text[pos] === '*' || text[pos] === '/') {
      result = text[pos++] === '*' ? result * value() : result / value();
    }
    return result;
  };
  const sum = (): number => {
    let result = product();
    while (text[pos] === '+' || text[pos] === '-') {
      result = text[pos++] === '+' ? result + product() : result - product();
    }
    return result;
  };

  const result = sum();
  if (pos !== text.length || !Number.isFinite(result)) return null;
  // Round to 3 decimal places to avoid floating-point noise
  return Math.round(result * 1000) / 1000;
}
