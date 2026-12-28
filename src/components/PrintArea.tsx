import { memo } from 'react';
import type { Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import { sanitizePhonetic } from '../lib/speechAndUtils';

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
    <div id="cardora-print-sheet" dir={lang === 'fa' ? 'rtl' : 'ltr'}>
      <div className="print-brand" dir="ltr" lang="en">
        Cardora
      </div>
      <h2>
        {t.printTitle}
        {username ? ` — ${username}` : ''}
      </h2>
      <p className="print-sub">{t.printSub(cards.length)}</p>
      {orderedKeys.map((key) => (
        <div key={key}>
          <div className="print-cat" dir="auto">{key}</div>
          <table>
            <tbody>
              {groups[key].map((c) => {
                const cleanPhon = sanitizePhonetic(c.phonetic);
                return (
                  <tr key={c.id}>
                    <td className="w">
                      <div dir="ltr">{c.word}</div>
                      {(cleanPhon || c.partOfSpeech) && (
                        <div
                          dir="ltr"
                          style={{
                            fontSize: '10.5px',
                            color: '#625B54',
                            fontWeight: 400,
                            marginTop: '2px',
                          }}
                        >
                          {cleanPhon && (
                            <span className="font-phonetic" style={{ color: '#B45309' }}>
                              {cleanPhon}
                            </span>
                          )}
                          {cleanPhon && c.partOfSpeech ? ' · ' : ''}
                          {c.partOfSpeech || ''}
                        </div>
                      )}
                      {c.example && (
                        <div
                          dir="auto"
                          style={{
                            fontSize: '10px',
                            color: '#4A443E',
                            fontWeight: 400,
                            fontStyle: 'italic',
                            marginTop: '2px',
                          }}
                        >
                          {c.example}
                        </div>
                      )}
                    </td>
                    <td dir="auto">
                      <div>{c.meaning}</div>
                      {(Array.isArray(c.synonyms) && c.synonyms.length > 0) && (
                        <div dir="ltr" style={{ fontSize: '10px', color: '#047857', marginTop: '3px' }}>
                          ≈ {c.synonyms.slice(0, 6).join(', ')}
                        </div>
                      )}
                      {(Array.isArray(c.antonyms) && c.antonyms.length > 0) && (
                        <div dir="ltr" style={{ fontSize: '10px', color: '#0369A1', marginTop: '2px' }}>
                          ≠ {c.antonyms.slice(0, 5).join(', ')}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
});
