export interface Sort { key: string; descending: boolean }

/** Clicking the column that is sorted already turns it around. */
export const nextSort = (sort: Sort, key: string): Sort => ({ key, descending: sort.key === key && !sort.descending });

/** Sorts by one property, and by `name` where that is equal. Rows without a value come last. */
export function sortRows<T extends { name: string }>(rows: T[], { key, descending }: Sort): T[] {
  const compare = (a: any, b: any): number =>
    typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });
  const isEmpty = (value: unknown) => value === null || value === undefined || value === '';
  return [...rows].sort((rowA, rowB) => {
    const a = (rowA as any)[key];
    const b = (rowB as any)[key];
    if (isEmpty(a) !== isEmpty(b)) return isEmpty(a) ? 1 : -1;
    const order = isEmpty(a) ? 0 : compare(a, b) * (descending ? -1 : 1);
    return order || compare(rowA.name, rowB.name);
  });
}
