// База в памяти для тестов: только те операции Prisma, которыми пользуется проверяемый код.
// lib/prisma.ts берёт готовый клиент из globalThis.prisma, поэтому useFakePrisma() вызывается до импорта модулей.
type Row = Record<string, any>;

const eq = (a: any, b: any) => (a instanceof Date || b instanceof Date ? +new Date(a) === +new Date(b) : (a ?? null) === (b ?? null));

function matchField(value: any, cond: any): boolean {
  if (cond === null || typeof cond !== 'object' || cond instanceof Date) return eq(value, cond);
  return Object.entries(cond).every(([op, x]: [string, any]) => {
    switch (op) {
      case 'in': return x.some((v: any) => eq(value, v));
      case 'notIn': return !x.some((v: any) => eq(value, v));
      case 'not': return !matchField(value, x);
      case 'gte': return value != null && value >= x;
      case 'gt': return value != null && value > x;
      case 'lte': return value != null && value <= x;
      case 'lt': return value != null && value < x;
      case 'startsWith': return String(value ?? '').startsWith(x);
      case 'contains': return String(value ?? '').includes(x);
      default: throw new Error(`fake-prisma: условие ${op} не поддержано`);
    }
  });
}

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (cond === undefined) return true;
    if (k === 'OR') return cond.some((w: Row) => matches(row, w));
    if (k === 'AND') return [cond].flat().every((w: Row) => matches(row, w));
    if (k === 'NOT') return ![cond].flat().some((w: Row) => matches(row, w));
    if (k.includes('_') && !(k in row)) return matches(row, cond); // составной ключ вида userId_id
    return matchField(row[k], cond);
  });
}

const DEFAULTS: Record<string, () => Row> = {
  mention: () => ({ handled: false, handledAt: null, handledSource: null, queued: false, deleted: false, deletedAt: null }),
  promise: () => ({ ask: false, deleted: false, deletedAt: null, completedSource: null, rejectReason: null, updatedAt: new Date(), createdAt: new Date() }),
  savedItem: () => ({ handled: false, handledAt: null }),
};

function table(name: string, rows: Row[]) {
  const find = (where?: Row) => rows.filter((r) => matches(r, where));
  const insert = (data: Row) => { const r = { ...DEFAULTS[name]?.(), ...data }; rows.push(r); return r; };
  return {
    findMany: async ({ where, take }: any = {}) => find(where).slice(0, take ?? undefined).map((r) => ({ ...r })),
    findFirst: async ({ where }: any = {}) => { const r = find(where)[0]; return r ? { ...r } : null; },
    findUnique: async ({ where }: any) => { const r = find(where)[0]; return r ? { ...r } : null; },
    count: async ({ where }: any = {}) => find(where).length,
    create: async ({ data }: any) => insert(data),
    createMany: async ({ data }: any) => { data.forEach(insert); return { count: data.length }; },
    update: async ({ where, data }: any) => {
      const r = find(where)[0];
      if (!r) throw new Error(`fake-prisma: ${name}.update не нашёл запись`);
      return Object.assign(r, data);
    },
    updateMany: async ({ where, data }: any) => { const rs = find(where); rs.forEach((r) => Object.assign(r, data)); return { count: rs.length }; },
    upsert: async ({ where, update, create }: any) => { const r = find(where)[0]; return r ? Object.assign(r, update) : insert(create); },
    deleteMany: async ({ where }: any = {}) => {
      const gone = new Set(find(where));
      for (let i = rows.length - 1; i >= 0; i--) if (gone.has(rows[i])) rows.splice(i, 1);
      return { count: gone.size };
    },
  };
}

export type FakeDb = Record<string, Row[]>;

// Возвращает содержимое таблиц: db.promise, db.mention и так далее. Таблица появляется при первом обращении.
export function useFakePrisma(): FakeDb {
  const store: FakeDb = {};
  const db = new Proxy(store, { get: (t, k: string) => (t[k] ??= []) });
  (globalThis as any).prisma = new Proxy({}, {
    get: (_t, k: string) => {
      if (k === 'then') return undefined;
      if (k.startsWith('$')) return async () => 0;
      return table(k, db[k]);
    },
  });
  return db;
}

export function resetDb(db: FakeDb) {
  for (const k of Object.keys(db)) db[k].length = 0;
}
