import { prisma } from '@/lib/prisma';

export async function loadAnalyzedSet(userId: string, ids: string[]): Promise<{ set: Set<string>; error?: string }> {
  if (ids.length === 0) return { set: new Set<string>() };
  try {
    const rows = await prisma.analyzedMessage.findMany({
      where: { userId, id: { in: ids } },
      select: { id: true },
    });
    return { set: new Set<string>(rows.map((r) => r.id)) };
  } catch (e: any) {
    console.error('[analyzed] load failed:', e?.message ?? e);
    return { set: new Set<string>(), error: String(e?.message ?? e).slice(0, 200) };
  }
}

export async function markAnalyzed(userId: string, ids: string[]): Promise<{ saved: number; error?: string }> {
  if (ids.length === 0) return { saved: 0 };
  try {
    const res = await prisma.analyzedMessage.createMany({
      data: ids.map((id) => ({ userId, id })),
      skipDuplicates: true,
    });
    return { saved: res.count };
  } catch (e: any) {
    console.error('[analyzed] mark failed:', e?.message ?? e);
    return { saved: 0, error: String(e?.message ?? e).slice(0, 200) };
  }
}
