import { escapeMarkdown } from 'discord.js';

/** For text from members' apps, so that it can't format a message or hide a link behind other words. */
export const plain = (text: string): string => escapeMarkdown(text, { maskedLink: true });

export function joinWithLimit(lines: string[], maxLength: number): string {
  let result = '';
  for (let i = 0; i < lines.length; i++) {
    const next = result ? `${result}\n${lines[i]}` : lines[i];
    if (next.length > maxLength - 20) {
      return `${result}\n…and ${lines.length - i} more`;
    }
    result = next;
  }
  return result;
}

export function truncate(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export function formatAmount(value: number, unit: string): string {
  const amount = value.toLocaleString('en-US');
  return unit === 'count' ? `${amount} ${value === 1 ? 'session' : 'sessions'}` : `${amount} ${unit}`;
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
