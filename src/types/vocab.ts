export type Lang = 'fa' | 'en';
export type Gender = 'female' | 'male';

export interface VocabCard {
  id: string;
  word: string;
  meaning: string;
  category: string | null;
  reviewCount: number;
  mastered: boolean;
  createdAt?: unknown;
}

export interface DictionaryResult {
  phonetic?: string;
  audioUrl?: string;
  definitions: Array<{
    partOfSpeech: string;
    definition: string;
  }>;
  synonyms: string[];
}

export interface WorkspaceUser {
  uid: string;
  username: string;
  gender: Gender;
  categories: string[];
}

export interface WorkspaceSnapshot {
  user: WorkspaceUser;
  cards: VocabCard[];
}

export const MASTERY_THRESHOLD = 5;

export const PORTRAIT_PATHS: Record<Gender, { open: string; closed: string }> = {
  female: {
    open: '/src/assets/images/portrait_female_ginger_open_1797353035908.jpg',
    closed: '/src/assets/images/portrait_female_ginger_closed_1797353280638.jpg',
  },
  male: {
    open: '/src/assets/images/portrait_male_glasses_open_1797353276362.jpg',
    closed: '/src/assets/images/portrait_male_glasses_closed_1797353274576.jpg',
  },
};
