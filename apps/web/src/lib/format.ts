export const money = (n: number) => `$${Number.isInteger(n) || n >= 10 ? Math.round(n) : n.toFixed(2)}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
