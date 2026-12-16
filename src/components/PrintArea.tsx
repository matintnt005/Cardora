import type { Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';

interface PrintAreaProps {
  lang: Lang;
  username: string | null;
  cards: VocabCard[];
}

export function PrintArea({ lang, username, cards }: PrintAreaProps) {
  const t = translations[lang];
  const groups: Record<string, VocabCard[]> = {};
  cards.forEach((c) => {
    const key = c.category ? formatCategoryName(c.category, lang) : t.noCategory;
    if (!groups[key]) groups[key] = [];
    groups[key].push(c);
  });

  const orderedKeys = Object.keys(groups).sort((a, b) => {
    if (a === t.noCategory) return 1;
    if (b === t.noCategory) return -1;
    return a.localeCompare(b);
  });

  return (
    <div id="print-area" dir={lang === 'fa' ? 'rtl' : 'ltr'}>
      <h2>
        {t.printTitle}
        {username ? ` — ${username}` : ''}
      </h2>
      <p className="print-sub">{t.printSub(cards.length)}</p>
      {orderedKeys.map((key) => (
        <div key={key}>
          <div className="print-cat">{key}</div>
          <table>
            <tbody>
              {groups[key].map((c) => (
                <tr key={c.id}>
                  <td className="w">{c.word}</td>
                  <td>{c.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
