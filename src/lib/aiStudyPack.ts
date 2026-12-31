import type { Lang, VocabCard } from '../types/vocab';
import { splitMeanings } from './meanings';
import { sanitizePhonetic } from './speechAndUtils';

export type AiPackTemplateId =
  | 'story'
  | 'game'
  | 'visual'
  | 'production'
  | 'dialogue';

export interface AiPackTemplate {
  id: AiPackTemplateId;
  instructionsEn: string;
  instructionsFa: string;
}

export const AI_STUDY_PACK_TEMPLATES: readonly AiPackTemplate[] = [
  {
    id: 'story',
    instructionsEn: [
      'Write an engaging, vivid, and memorable short story that naturally weaves in ALL the vocabulary words listed below.',
      'Rules:',
      '1. Keep every target word in its exact English form and **bold** it the first time (and whenever highlighted) it appears.',
      '2. Make the context around each word rich enough that its meaning feels intuitive.',
      '3. At the end of the story, add a brief "Natural Usage Notes" section summarizing any subtle register, preposition, or collocation tips for these words.',
    ].join('\n'),
    instructionsFa: [
      'یک داستان کوتاه جذاب، تصویری و به‌یادماندنی بنویس که تمام واژگان انگلیسی فهرست زیر به‌طور طبیعی در آن به کار رفته باشند.',
      'قوانین:',
      '1. هر واژه هدف را به همان شکل انگلیسی بنویس و آن را **bold** کن.',
      '2. بافت جملات را طوری بنویس که معنی و حس هر واژه به‌طور شهودی منتقل شود.',
      '3. در پایان داستان، یک بخش کوتاه «نکات کاربردی طبیعی» به فارسی اضافه کن که حروف اضافه، بافت رسمی/غیررسمی یا ترکیب‌های مهم این واژه‌ها را توضیح دهد.',
    ].join('\n'),
  },
  {
    id: 'game',
    instructionsEn: [
      'Act as an interactive text-adventure game master / quiz host using the vocabulary list below.',
      'Rules:',
      '1. Do NOT reveal all answers or dump explanations upfront.',
      '2. Start Stage 1 immediately with an atmospheric scenario and challenge me to use 2–3 of the target words in my reply (or pick/fix the right word in context) to unlock the next stage.',
      '3. After each of my turns, give crisp feedback (praise natural usage, gently correct mistakes), track my score, and continue to the next stage until all words are mastered.',
    ].join('\n'),
    instructionsFa: [
      'به عنوان گرداننده یک بازی متنی ماجراجویی و تعاملی (Interactive Game Master) با فهرست واژگان زیر عمل کن.',
      'قوانین:',
      '1. همه پاسخ‌ها و توضیح‌ها را یکجا چاپ نکن.',
      '2. همین الان مرحله 1 را با یک سناریوی جذاب شروع کن و از من بخواه با استفاده درست از 2 تا 3 واژه هدف (یا انتخاب/تکمیل در موقعیت) مرحله را رد کنم.',
      '3. بعد از هر پاسخ من، بازخورد دقیق بده (درستی کاربرد و پیشنهاد طبیعی‌تر)، امتیاز را بشمار و مرحله بعدی را باز کن تا تمام واژه‌ها مرور شوند.',
    ].join('\n'),
  },
  {
    id: 'visual',
    instructionsEn: [
      'Help me lock the vocabulary list below into long-term visual memory.',
      'For EACH word, provide:',
      '1. A funny, absurd, or vivid mental imagery mnemonic (connecting the sound/spelling of the word with its meaning).',
      '2. A ready-to-paste image/comic storyboard prompt describing a single memorable scene (and optionally a short multi-panel comic prompt connecting 3–4 words together in one visual story).',
    ].join('\n'),
    instructionsFa: [
      'کمک کن تمام واژگان فهرست زیر را با تصویرسازی ذهنی وارد حافظه بلندمدت کنم.',
      'برای هر واژه این موارد را بنویس:',
      '1. یک کد یادآور تصویری و بامزه یا اغراق‌شده به فارسی (که تلفظ/شکل کلمه انگلیسی را به معنی آن گره بزند).',
      '2. یک پرامپت آماده تولید تصویر یا کمیک (به انگلیسی، آماده کپی برای ابزارهای ساخت تصویر) که یک صحنه به‌یادماندنی بسازد، همراه با یک ایده کمیک چندفریمی که چند کلمه را به هم وصل کند.',
    ].join('\n'),
  },
  {
    id: 'production',
    instructionsEn: [
      'Be my active English writing & production coach (using the Generation Effect).',
      'Rules:',
      '1. NEVER explain or dump the whole list at once.',
      '2. Present ONLY 2 words per turn (show just the words, and wait for my reply).',
      '3. Ask me to write 1–2 original sentences combining or using those 2 words naturally.',
      '4. When I respond, evaluate my grammar, tone, and collocations, suggest a native-sounding polish if helpful, and only then introduce the next 2 words.',
    ].join('\n'),
    instructionsFa: [
      'به عنوان مربی تمرین تولید جمله (Generation Effect) با من کار کن.',
      'قوانین:',
      '1. هیچ‌وقت همه واژه‌ها را یکجا توضیح نده.',
      '2. در هر نوبت فقط 2 واژه از فهرست زیر را به من بده و صبر کن.',
      '3. از من بخواه با آن 2 واژه یک یا دو جمله طبیعی انگلیسی بنویسم.',
      '4. بعد از ارسال جمله‌هایم، گرامر، لحن و هم‌آیی‌ها را اصلاح و نسخه طبیعی‌تر بومی را پیشنهاد بده، و بعد سراغ 2 واژه بعدی برو.',
    ].join('\n'),
  },
  {
    id: 'dialogue',
    instructionsEn: [
      'Create a realistic, natural-sounding everyday or workplace dialogue featuring ALL the vocabulary words below.',
      'Rules:',
      '1. **Bold** every target word inside the dialogue so it stands out.',
      '2. After the dialogue, list 2–3 high-frequency natural collocations for each target word with a quick example phrase.',
    ].join('\n'),
    instructionsFa: [
      'یک گفتگوی واقعی و کاملاً طبیعی (روزمره یا کاری) به انگلیسی بنویس که تمام واژگان فهرست زیر در آن به کار رفته باشند.',
      'قوانین:',
      '1. هر واژه هدف را داخل متن گفتگو **bold** کن.',
      '2. بعد از گفتگو، برای هر واژه 2 تا 3 هم‌آیی (Collocation) بسیار پرکاربرد همراه با توضیح کوتاه فارسی و یک عبارت نمونه بنویس.',
    ].join('\n'),
  },
] as const;

export function buildWordListMarkdown(cards: VocabCard[], dateLabel: string): string {
  const lines: string[] = [
    `# Cardora Vocabulary Export — ${dateLabel}`,
    `Total words: ${cards.length}`,
    '',
  ];

  cards.forEach((card, idx) => {
    const cleanPhon = sanitizePhonetic(card.phonetic);
    const meanings = splitMeanings(card.meaning);
    const meaningText = meanings.length > 0 ? meanings.join(', ') : card.meaning.trim();
    const headerParts = [`${idx + 1}. **${card.word.trim()}**`];
    if (cleanPhon) headerParts.push(`\`${cleanPhon}\``);
    if (card.partOfSpeech?.trim()) headerParts.push(`*(${card.partOfSpeech.trim()})*`);

    lines.push(headerParts.join(' '));
    lines.push(`   - Meaning: ${meaningText}`);
    if (card.category?.trim()) {
      lines.push(`   - Category: ${card.category.trim()}`);
    }
    if (Array.isArray(card.synonyms) && card.synonyms.length > 0) {
      lines.push(`   - Synonyms: ${card.synonyms.slice(0, 8).join(', ')}`);
    }
    if (Array.isArray(card.antonyms) && card.antonyms.length > 0) {
      lines.push(`   - Antonyms: ${card.antonyms.slice(0, 6).join(', ')}`);
    }
    if (card.example?.trim()) {
      lines.push(`   - Example: "${card.example.trim()}"`);
    }
    if (card.mnemonic?.trim()) {
      lines.push(`   - Memory Hook: ${card.mnemonic.trim()}`);
    }
    if (card.notes?.trim()) {
      lines.push(`   - Notes: ${card.notes.trim()}`);
    }
    lines.push('');
  });

  return lines.join('\n').trim() + '\n';
}

export function buildFullAiPrompt(
  templateId: AiPackTemplateId,
  cards: VocabCard[],
  dateLabel: string,
  uiLang: Lang
): string {
  const tpl =
    AI_STUDY_PACK_TEMPLATES.find((item) => item.id === templateId) ||
    AI_STUDY_PACK_TEMPLATES[0];
  const instructions = uiLang === 'fa' ? tpl.instructionsFa : tpl.instructionsEn;
  const wordList = buildWordListMarkdown(cards, dateLabel);

  return `${instructions}\n\n---\n\n${wordList}`;
}

function isMobileOrStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMobile = isIos || /Android|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const navStandalone = Boolean((navigator as { standalone?: boolean }).standalone);
  const mqStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return isMobile || navStandalone || mqStandalone;
}

export async function downloadWordListFile(
  content: string,
  dateLabel: string,
  ext: 'md' | 'txt'
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const safeDate = dateLabel.replace(/[^0-9-]/g, '') || new Date().toISOString().slice(0, 10);
  const filename = `cardora-words-${safeDate}.${ext}`;
  const mime = ext === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  const blob = new Blob([content], { type: mime });

  if (isMobileOrStandalonePwa() && typeof File !== 'undefined' && typeof navigator !== 'undefined') {
    try {
      const file = new File([blob], filename, { type: mime });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `Cardora Words (${safeDate})`,
        });
        return;
      }
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError')
      ) {
        return;
      }
      // Fall through to anchor download
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
