"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.findClosest = findClosest;
// Exact match, then substring containment (shortest name wins), then Levenshtein distance.
function findClosest(query, items, nameOf) {
    const q = query.toLowerCase();
    const name = (item) => nameOf(item).toLowerCase();
    const exact = items.find((item) => name(item) === q);
    if (exact)
        return exact;
    const containing = items.filter((item) => name(item).includes(q));
    if (containing.length) {
        return containing.sort((a, b) => name(a).length - name(b).length)[0];
    }
    let best = items[0];
    let bestDistance = levenshtein(q, name(best));
    for (const item of items.slice(1)) {
        const distance = levenshtein(q, name(item));
        if (distance < bestDistance) {
            bestDistance = distance;
            best = item;
        }
    }
    return best;
}
function levenshtein(a, b) {
    const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++)
        dp[i][0] = i;
    for (let j = 0; j <= b.length; j++)
        dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            dp[i][j] = a[i - 1] === b[j - 1]
                ? dp[i - 1][j - 1]
                : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
        }
    }
    return dp[a.length][b.length];
}
