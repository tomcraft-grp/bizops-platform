// The words of the page builder: the keys are the English text, the Thai is in lib/i18n.storefront.ts. Its own lookup comes first, so a shorter translation of the same English
// word elsewhere in the back office never ends up here.
import { useCallback } from 'react';
import { useLang } from '../../domain/store';
import { t, type Lang } from '../../lib/i18n';
import { TH_STOREFRONT } from '../../lib/i18n.storefront';

export type Say = (s: string, vars?: Record<string, string | number>) => string;
export const say = (lang: Lang): Say => (s, vars) => (lang === 'th' && TH_STOREFRONT[s] ? TH_STOREFRONT[s].replace(/\{(\w+)\}/g, (m, k: string) => (vars && k in vars ? String(vars[k]) : m)) : t(lang, s, vars));
export function useSay(): Say { const lang = useLang(); return useCallback(say(lang), [lang]); }     // eslint-disable-line react-hooks/exhaustive-deps
/** A moment, in the words of the person's language. */
export function useWhen(): (iso: string | null | undefined) => string {
  const lang = useLang();
  return (iso) => (iso ? new Date(iso).toLocaleString(lang === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '–');
}
