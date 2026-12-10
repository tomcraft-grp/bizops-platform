// Which product groups a LINE member sees in the customer shop (migration 20261210100000_member_visibility). The database decides and filters everything (the catalogue, search, a direct
// link, the cart and the order); this file only talks to its two functions and works out what the LINE members page shows. No choice for a member = every product.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { rpc } from '../shop/api';
import { toast } from '../domain/store';
import { DEMO_SEED } from '../domain/demo';
import { accessMissing } from './lineMemberAccess';

export interface VisibilityChoice { id: string; code: string; name_th: string; name_en: string | null; is_group: boolean; parent_id: string | null; /** products on sale now (a group: all of its categories) */ on_sale: number }
export interface Visibility { /** products on sale now */ total: number; choices: VisibilityChoice[]; /** member id -> the chosen category / group ids; a member who sees everything is not in here */ members: Record<string, string[]> }

export const visibilityApi = {
  load: () => rpc<Visibility>('shop_member_visibility'),
  /** An empty list = the member sees everything. SUPER_ADMIN only (the database checks). */
  save: (profileId: string, ids: string[]) => rpc<{ changed: boolean; categories: string[] }>('shop_member_set_categories', { p_profile: profileId, p_categories: ids }),
};

/** The choices as the page lists them: every group with its categories, then the categories without a group (the order of the database is kept). */
export function choiceTree(choices: VisibilityChoice[]): { head: VisibilityChoice; children: VisibilityChoice[] }[] {
  const ids = new Set(choices.map((c) => c.id));
  return choices.filter((c) => !c.parent_id || !ids.has(c.parent_id)).map((head) => ({ head, children: choices.filter((c) => c.parent_id === head.id) }));
}

/** Tick or untick one choice. Ticking a group takes the place of its categories (the group covers them, also the ones added later). */
export function toggleChoice(selected: string[], c: VisibilityChoice, choices: VisibilityChoice[]): string[] {
  if (selected.includes(c.id)) return selected.filter((x) => x !== c.id);
  const covered = new Set(choices.filter((x) => x.parent_id === c.id).map((x) => x.id));
  return [...selected.filter((x) => !covered.has(x)), c.id];
}

/** How many products on sale a selection shows (a category inside a chosen group is counted once). */
export function onSaleCount(selected: string[], choices: VisibilityChoice[]): number {
  return choices.filter((c) => selected.includes(c.id) && !(c.parent_id && selected.includes(c.parent_id))).reduce((n, c) => n + c.on_sale, 0);
}

/** Who sees what, read once. null = not read, not allowed (not staff), or a database without the migration: the screens then leave the tags out. */
export function useVisibility(enabled = true) {
  const [vis, setVis] = useState<Visibility | null>(null);
  const reload = useCallback(async () => {
    try { setVis(await visibilityApi.load()); } catch (e) { const m = (e as Error).message; if (!accessMissing(m) && (e as { code?: string }).code !== 'FORBIDDEN') toast('error', m); }
  }, []);
  useEffect(() => { if (enabled && !DEMO_SEED) void reload(); }, [enabled, reload]);      // the demo build must not call the real project
  return { vis, reload };
}

/** The member account behind a customer of this device: the customer app links them by LINE id, or by "account:<id>" for a sign-in without LINE. Null = no account in the central database. */
export async function memberIdOf(lineUserId: string): Promise<string | null> {
  if (lineUserId.startsWith('account:')) return lineUserId.slice(8);
  const { data } = await supabase.from('profiles').select('id').eq('line_user_id', lineUserId).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}
