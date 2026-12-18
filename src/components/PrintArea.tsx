import { memo } from 'react';
import type { Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';

interface PrintAreaProps {
  lang: Lang;
  username: string | null;
  cards: VocabCard[];
}

export const PrintArea = memo(function PrintArea({ lang, username, cards }: PrintAreaProps) {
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
                  <td className="w">
                    <div dir="ltr">{c.word}</div>
                    {(c.phonetic || c.partOfSpeech) && (
                      <div
                        dir="ltr"
                        style={{ fontSize: '10px', color: '#555555', fontWeight: 400, marginTop: '2px' }}
                      >
                        {[c.phonetic, c.partOfSpeech].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {c.example && (
                      <div
                        dir="auto"
                        style={{ fontSize: '10px', color: '#444444', fontWeight: 400, fontStyle: 'italic', marginTop: '2px' }}
                      >
                        {c.example}
                      </div>
                    )}
                  </td>
                  <td dir="auto">{c.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
});
