import { CodeSnippet, SnippetCategory } from '../types';

const SNIPPETS_STORAGE_KEY = 'patchstudio_snippets_v1';

export const CATEGORIES: SnippetCategory[] = ['Sicurezza', 'UI', 'Utility', 'API', 'Altro'];

export const LANGUAGE_OPTIONS = ['ts', 'tsx', 'js', 'jsx', 'html', 'css', 'json', 'sql', 'txt'];

export const CATEGORY_BADGE_CLASSES: Record<SnippetCategory, string> = {
  Sicurezza:
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  UI: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
  Utility:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#1E2430] dark:text-slate-300 dark:border-[#30384A]',
  API: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
  Altro:
    'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/60',
};

export interface SnippetFormState {
  id: string | null;
  title: string;
  filePath: string;
  language: string;
  category: SnippetCategory;
  description: string;
  code: string;
}

export const EMPTY_FORM: SnippetFormState = {
  id: null,
  title: '',
  filePath: 'src/utils/snippet.ts',
  language: 'ts',
  category: 'Utility',
  description: '',
  code: '',
};

export function loadSnippets(): CodeSnippet[] {
  try {
    const raw = window.localStorage.getItem(SNIPPETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CodeSnippet =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.code === 'string' &&
        typeof item.filePath === 'string'
    );
  } catch {
    return [];
  }
}

export function saveSnippets(items: CodeSnippet[]): boolean {
  try {
    window.localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

export function formatAsFileProtocol(filePath: string, language: string, code: string): string {
  const cleanPath = filePath.trim() || 'snippet.txt';
  const cleanLang = language.trim() || 'txt';
  return `FILE: ${cleanPath}\n\`\`\`${cleanLang}\n${code}\n\`\`\``;
}

export function formatShortDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString('it-IT', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

