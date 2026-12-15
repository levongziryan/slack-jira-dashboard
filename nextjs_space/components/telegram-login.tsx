'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

type Status = { configured: boolean; connected: boolean; name?: string; username?: string; error?: string; waitingCode?: boolean };
type Step = 'phone' | 'code' | 'password';

const btn = 'px-3 py-1.5 text-xs rounded-lg border border-input bg-background hover:bg-muted disabled:opacity-50 transition';
const input = 'w-full px-3 py-1.5 text-sm rounded-lg border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring';

// Вход в Telegram под своим аккаунтом: номер, код из Telegram, облачный пароль (если включён).
export function TelegramLogin({ disabled, onChanged }: { disabled: boolean; onChanged: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    fetch('/api/telegram/auth', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: Status) => setStatus(d))
      .catch(() => setStatus(null));
  };
  useEffect(() => { load(); }, [disabled]);

  const post = async (body: Record<string, string>) => {
    setBusy(true);
    try {
      const res = await fetch('/api/telegram/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(d?.error ?? 'Ошибка входа'); return null; }
      return d;
    } catch {
      toast.error('Ошибка сети');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    const d = await post({ step: 'send', phone });
    if (d?.ok) { setStep('code'); toast.success(d.viaApp ? 'Код отправлен в приложение Telegram' : 'Код отправлен по SMS'); }
  };
  const sendCodeValue = async () => {
    const d = await post({ step: 'code', code });
    if (d?.needPassword) { setStep('password'); return; }
    if (d?.connected) { toast.success('Telegram подключён'); setStep('phone'); setCode(''); load(); onChanged(); }
  };
  const sendPassword = async () => {
    const d = await post({ step: 'password', password });
    setPassword('');
    if (d?.connected) { toast.success('Telegram подключён'); setStep('phone'); setCode(''); load(); onChanged(); }
  };
  const logout = async () => {
    if (!window.confirm('Завершить сеанс Telegram в дашборде?')) return;
    setBusy(true);
    await fetch('/api/telegram/auth', { method: 'DELETE' }).catch(() => null);
    setBusy(false);
    load();
    onChanged();
  };

  if (!status) return null;
  if (!status.configured) return <p className="text-xs text-muted-foreground">Сохраните api_id и api_hash, затем войдите в Telegram.</p>;

  if (status.connected) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-success">Вход выполнен: {status.name}{status.username ? ` (@${status.username})` : ''}</span>
        <button type="button" onClick={logout} disabled={busy} className={btn}>Отключить</button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {status.error && <p className="text-xs text-destructive">{status.error}</p>}
      {step === 'phone' && (
        <div className="flex gap-2">
          <input className={input} type="tel" autoComplete="tel" placeholder="+375XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button type="button" onClick={sendCode} disabled={busy || disabled || !phone.trim()} className={`${btn} shrink-0`}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Получить код'}
          </button>
        </div>
      )}
      {step === 'code' && (
        <div className="flex gap-2">
          <input className={input} inputMode="numeric" autoComplete="one-time-code" placeholder="Код из Telegram" value={code} onChange={(e) => setCode(e.target.value)} />
          <button type="button" onClick={sendCodeValue} disabled={busy || !code.trim()} className={`${btn} shrink-0`}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Войти'}
          </button>
        </div>
      )}
      {step === 'password' && (
        <div className="flex gap-2">
          <input className={input} type="password" autoComplete="current-password" placeholder="Облачный пароль Telegram" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" onClick={sendPassword} disabled={busy || !password} className={`${btn} shrink-0`}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Войти'}
          </button>
        </div>
      )}
      {step !== 'phone' && (
        <button type="button" onClick={() => { setStep('phone'); setCode(''); setPassword(''); }} className="text-xs text-muted-foreground underline">
          Ввести номер заново
        </button>
      )}
      <p className="text-xs text-muted-foreground">
        Дашборд войдёт как ещё одно устройство (Telegram: Настройки, Устройства). Участники чатов этого не видят.
        Сеанс хранится зашифрованным, завершить его можно кнопкой «Отключить» или в Telegram.
      </p>
    </div>
  );
}
