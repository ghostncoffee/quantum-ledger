"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.joinWithLimit = joinWithLimit;
exports.truncate = truncate;
exports.formatAmount = formatAmount;
exports.capitalize = capitalize;
function joinWithLimit(lines, maxLength) {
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
function truncate(text, maxLength) {
    return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
function formatAmount(value, unit) {
    const amount = value.toLocaleString('en-US');
    return unit === 'count' ? `${amount} ${value === 1 ? 'session' : 'sessions'}` : `${amount} ${unit}`;
}
function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
}
