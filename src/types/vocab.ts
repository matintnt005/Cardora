import portraitFemaleClosed from '../assets/images/portrait_female_ginger_closed_1797353280638.jpg';
import portraitFemaleOpen from '../assets/images/portrait_female_ginger_open_1797353035908.jpg';
import portraitFemaleSmirk from '../assets/images/portrait_female_ginger_smirk_1797620181108.jpg';
import portraitMaleClosed from '../assets/images/portrait_male_glasses_closed_1797353274576.jpg';
import portraitMaleOpen from '../assets/images/portrait_male_glasses_open_1797353276362.jpg';
import portraitMaleSmirk from '../assets/images/portrait_male_glasses_smirk_1797620182490.jpg';

export type Lang = 'fa' | 'en';
export type Gender = 'female' | 'male';
export type Theme = 'dark' | 'light';

export interface VocabCard {
  id: string;
  word: string;
  meaning: string;
  category: string | null;
  reviewCount: number;
  mastered: boolean;
  createdAt?: unknown;
  nextReviewAt?: number | null;
  lastReviewedAt?: number | null;
  intervalDays?: number;
  lapseCount?: number;
  example?: string | null;
  phonetic?: string | null;
  partOfSpeech?: string | null;
  synonyms?: string[];
  antonyms?: string[];
  notes?: string | null;
  mnemonic?: string;
  updatedAt?: number;
}

export interface DictionaryResult {
  phonetic?: string;
  audioUrl?: string;
  usAudioUrl?: string;
  ukAudioUrl?: string;
  definitions: Array<{
    partOfSpeech: string;
    definition: string;
    example?: string;
  }>;
  examples: string[];
  synonyms: string[];
  antonyms: string[];
}

export interface WorkspaceUser {
  uid: string;
  username: string;
  email?: string | null;
  hasRecoveryKey?: boolean;
  gender: Gender;
  categories: string[];
}

export interface DailyStudyRecord {
  reviewed: number;
  scheduled: number;
  newWords: number;
  extraNew: number;
  goalAtTime: number;
  mastered: number;
  wordIds?: string[];
  updatedAt?: number;
}

export interface DailyStudyMergeInput {
  dateKey: string;
  reviewed: number;
  scheduled: number;
  newWords: number;
  extraNew: number;
  goalAtTime: number;
  mastered: number;
  wordIds?: string[];
  updatedAt: number;
}

export interface StudyPrefs {
  newCardsPerDay?: number;
  bonusNewDate?: string | null;
  bonusNewQuota?: number;
  heroDismissedDate?: string | null;
  categoryOrder?: string[];
}

export interface WorkspaceSnapshot {
  user: WorkspaceUser;
  cards: VocabCard[];
  studyDailyHistory?: Record<string, DailyStudyRecord>;
  studyPrefs?: StudyPrefs;
}

export const MASTERY_THRESHOLD = 5;

export const PORTRAIT_PATHS: Record<
  Gender,
  { open: string; closed: string; smirk?: string }
> = {
  female: {
    open: portraitFemaleOpen,
    closed: portraitFemaleClosed,
    smirk: portraitFemaleSmirk,
  },
  male: {
    open: portraitMaleOpen,
    closed: portraitMaleClosed,
    smirk: portraitMaleSmirk,
  },
};
