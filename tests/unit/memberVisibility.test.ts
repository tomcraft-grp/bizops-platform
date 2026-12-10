import { describe, expect, it } from 'vitest';
import { choiceTree, onSaleCount, seenNames, toggleChoice, type VisibilityChoice } from '../../src/lib/memberVisibility';
import { detailLines, actionLabel, itemText, type ActivityItem } from '../../src/lib/activityApi';

const c = (id: string, on_sale: number, parent_id: string | null = null, is_group = false): VisibilityChoice => ({ id, code: id, name_th: `ชื่อ ${id}`, name_en: null, is_group, parent_id, on_sale });
const POD = c('POD', 5, null, true), PUFF = c('Puff', 4, 'POD'), COIL = c('Coil', 1, 'POD'), DRINK = c('Kratom drink', 3);
const all = [POD, PUFF, COIL, DRINK];

describe('which products a member sees', () => {
  it('groups come with their categories, the others stand alone', () => {
    expect(choiceTree(all).map((t) => [t.head.id, t.children.map((x) => x.id)])).toEqual([['POD', ['Puff', 'Coil']], ['Kratom drink', []]]);
  });
  it('a category whose group is not in the list is still shown', () => { expect(choiceTree([PUFF, DRINK]).map((t) => t.head.id)).toEqual(['Puff', 'Kratom drink']); });
  it('ticking a group takes the place of its categories, and keeps the rest', () => {
    expect(toggleChoice(['Puff', 'Kratom drink'], POD, all)).toEqual(['Kratom drink', 'POD']);
    expect(toggleChoice(['POD'], POD, all)).toEqual([]);
    expect(toggleChoice([], PUFF, all)).toEqual(['Puff']);
  });
  it('the count never counts a category twice', () => {
    expect(onSaleCount(['POD', 'Kratom drink'], all)).toBe(8);
    expect(onSaleCount(['POD', 'Puff'], all)).toBe(5);
    expect(onSaleCount([], all)).toBe(0);
  });
  it('a member without a choice sees everything (null), others get the names in list order', () => {
    const v = { total: 9, choices: all, members: { a: ['Kratom drink', 'POD'], b: [] } };
    expect(seenNames(v, 'a')).toEqual(['ชื่อ POD', 'ชื่อ Kratom drink']);
    expect(seenNames(v, 'b')).toBeNull(); expect(seenNames(v, 'nobody')).toBeNull();
  });
});

describe('the activity log', () => {
  it('says whom, and from what to what', () => {
    const it0 = { src: 'access', id: 1, at: '', actor: null, who: '', entity: 'user', entity_id: 'x', action: 'access.visibility_change',
      detail: { target: 'x', target_name: 'ออย', changes: { products_seen: { old: 'All products', new: ['Kratom drink', 'POD'] } } } } as unknown as ActivityItem;
    expect(actionLabel(it0.action)).toBe('Chose which products a member sees');
    expect(itemText(it0)).toBe('ออย');
    expect(detailLines(it0)).toEqual([{ k: 'Products seen', old: 'All products', v: 'Kratom drink, POD' }]);
  });
});
