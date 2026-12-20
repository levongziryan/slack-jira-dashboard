// Единые правила имён в текстах задач, отчётов и статусов:
//  - владелец дашборда (имя из настройки "Ваше имя") заменяется на «я»;
//  - остальные люди сокращаются до вида «И.Фамилия».
// Чистые функции без обращений к сети: работают и на сервере, и в браузере.
// owner - варианты написания имени владельца ("Имя Фамилия", в том числе латиницей).

const L = '\\p{L}';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Основа слова для поиска в любом падеже: без последней буквы у слов длиннее 4 букв
// и у коротких, которые меняют окончание («Анна» -> «Анне», «Юлий» -> «Юлия»).
const stem = (w: string) => esc(w.length > 4 || (w.length > 2 && /[аяйь]$/i.test(w)) ? w.slice(0, -1) : w);

function ownerPairs(owner: string[] | undefined): [string, string][] {
  const out: [string, string][] = [];
  for (const raw of owner ?? []) {
    const parts = (raw ?? '').replace(/\s+/g, ' ').trim().split(' ');
    if (parts.length === 2 && parts[0] && parts[1]) out.push([parts[0], parts[1]]);
  }
  return out;
}

// Форма местоимения по окончанию имени в тексте относительно основной формы.
function selfForm(matchedFirst: string, baseFirst: string): string {
  const m = matchedFirst.toLowerCase();
  const b = baseFirst.toLowerCase();
  if (m === b) return 'я';
  const root = b.replace(/[аяйь]$/, '');
  const tail = m.startsWith(root) ? m.slice(root.length) : m.slice(-2);
  if (/^(ом|ем|ой|ей|ою|ею)$/.test(tail)) return 'мной';
  if (/^[ую]$/.test(tail)) return /[ая]$/.test(b) ? 'меня' : 'мне'; // «вижу Анну», но «передал Ивану»
  if (tail === 'е') return 'мне';
  if (/^[аяыи]$/.test(tail)) return 'меня';
  return 'я';
}

export function selfToI(text: string, owner?: string[]): string {
  let out = text ?? '';
  for (const [first, last] of ownerPairs(owner)) {
    const res = [
      { re: new RegExp(`(?<!${L})(${stem(first)}${L}*)\\s+${stem(last)}${L}*(?!${L})`, 'giu'), firstIdx: 1 },
      { re: new RegExp(`(?<!${L})${stem(last)}${L}*\\s+(${stem(first)}${L}*)(?!${L})`, 'giu'), firstIdx: 1 },
    ];
    for (const r of res) {
      out = out.replace(r.re, (...args: any[]) => {
        const matchedFirst = String(args[r.firstIdx]);
        const offset = Number(args[args.length - 2]);
        const whole = String(args[args.length - 1]);
        const f = selfForm(matchedFirst, first);
        // В начале текста и после точки местоимение пишется с большой буквы.
        const before = whole.slice(0, offset);
        return /^\s*$|[.!?]\s*$/.test(before) ? f[0].toUpperCase() + f.slice(1) : f;
      });
    }
  }
  if (out === text) return out;
  // Предлоги перед местоимением: «с мной» -> «со мной», «к мне» -> «ко мне».
  return out.replace(new RegExp(`(?<!${L})(с|к)(\\s+)(мной|мне)(?!${L})`, 'giu'), (m, p: string, sp: string, w: string) =>
    (p.toLowerCase() === 'с') === (w === 'мной') ? `${p}о${sp}${w}` : m);
}

export function isSelfName(name: string, owner?: string[]): boolean {
  const n = name.toLowerCase();
  return ownerPairs(owner).some(([a, b]) => n.includes(a.toLowerCase().slice(0, 4)) && n.includes(b.toLowerCase().slice(0, 4)));
}

// Сокращает «Имя Фамилия» (и «Фамилия Имя») из списка известных имён до «И.Фамилия».
// Падежи русских фамилий и имён учитываются по общему началу слова.
export function abbreviateNames(text: string, names: string[], owner?: string[]): string {
  let out = text ?? '';
  const seen = new Set<string>();
  for (const raw of names) {
    const name = (raw ?? '').replace(/\s+/g, ' ').trim();
    if (!name || seen.has(name.toLowerCase()) || isSelfName(name, owner)) continue;
    seen.add(name.toLowerCase());
    const parts = name.split(' ');
    if (parts.length !== 2) continue;
    const [a, b] = parts;
    // «Имя Фамилия» и «Фамилия Имя»: фамилию берём в той форме (падеже), в какой она найдена в тексте.
    const direct = new RegExp(`(?<!${L})${stem(a)}${L}*\\s+(${stem(b)}${L}*)(?!${L})`, 'giu');
    const reverse = new RegExp(`(?<!${L})(${stem(b)}${L}*)\\s+${stem(a)}${L}*(?!${L})`, 'giu');
    out = out.replace(direct, (_m, lastName: string) => `${a[0].toUpperCase()}.${lastName}`);
    out = out.replace(reverse, (_m, lastName: string) => `${a[0].toUpperCase()}.${lastName}`);
  }
  return out;
}

export function personalize(text: string, names: string[] = [], owner?: string[]): string {
  return abbreviateNames(selfToI(text, owner), names, owner);
}

// «Имя Фамилия» -> «И.Фамилия» для одного отображаемого имени (поля исполнителя, автора).
export function shortName(name: string | null | undefined, owner?: string[]): string {
  const n = (name ?? '').replace(/\s+/g, ' ').trim();
  if (!n) return '';
  if (isSelfName(n, owner)) return 'я';
  const parts = n.split(' ');
  if (parts.length !== 2) return n;
  return `${parts[0][0].toUpperCase()}.${parts[1]}`;
}
