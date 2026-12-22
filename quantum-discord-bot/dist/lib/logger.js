"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = void 0;
function log(level, message, ...rest) {
    const ts = new Date().toISOString();
    const line = `[${ts}] [${level.toUpperCase()}] ${message}`;
    if (level === 'error')
        console.error(line, ...rest);
    else if (level === 'warn')
        console.warn(line, ...rest);
    else
        console.log(line, ...rest);
}
exports.logger = {
    info: (message, ...rest) => log('info', message, ...rest),
    warn: (message, ...rest) => log('warn', message, ...rest),
    error: (message, ...rest) => log('error', message, ...rest),
};
