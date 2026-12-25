// Смена статуса обещания из браузера. Возвращает запись после изменения, при отказе бросает понятную ошибку.
export async function setPromiseStatus(id: string, status: string): Promise<{ status: string }> {
  const res = await fetch(`/api/promises/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error ?? 'Не удалось сохранить');
  return d;
}
