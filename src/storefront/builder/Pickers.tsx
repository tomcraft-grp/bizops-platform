// Choosing instead of typing: where a tap leads, products and categories, all from the shop's own lists.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, GripVertical, Plus, Trash2 } from 'lucide-react';
import { Button, Empty, ErrText, Field, Input, Modal, SearchBox, Select, Skeleton } from '../../ui/kit';
import { cx } from '../../lib/util';
import { useDebounced } from '../../shop/hooks';
import { shop, type ShopItem } from '../../shop/api';
import { baht } from '../../shop/format';
import { categoryName, ProductImage, useFacets } from '../../shop/ui';
import { type LinkKind, MAX_PICKS, moveTo, parseLink, toUrlLink } from '../model';
import { startDrag } from './sort';
import { useSay } from './words';

const KINDS: [LinkKind, string][] = [['', 'Nothing happens'], ['sku', 'A product'], ['cat', 'A category'], ['shop', 'All products'], ['new', 'New arrivals'], ['getreward', 'Rewards to exchange'], ['points', 'Points'], ['wallet', 'Wallet'],
  ['cart', 'Cart'], ['orders', 'My orders'], ['account', 'My account'], ['url', 'A website or LINE link']];

/** The products behind some SKU codes, read once each. */
export function useItems(skus: string[]): Record<string, ShopItem | null> {
  const [known, setKnown] = useState<Record<string, ShopItem | null>>({});
  const sig = skus.join(',');
  useEffect(() => {
    const ask = skus.filter((s) => s && !(s in known)); if (!ask.length) return undefined;
    let on = true;
    shop.items(ask).then((r) => { if (on) setKnown((k) => ({ ...k, ...Object.fromEntries(ask.map((s) => [s, r.find((x) => x.sku_code === s) ?? null])) })); }).catch(() => undefined);
    return () => { on = false; };
  }, [sig]);   // eslint-disable-line react-hooks/exhaustive-deps
  return known;
}

export function CategorySelect({ value, onChange, label, none }: { value: string; onChange: (code: string) => void; label?: string; /** the choice for "not one category" */ none?: string }) {
  const w = useSay(), { facets } = useFacets();
  return (
    <Select aria-label={label ?? w('Category')} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{none ?? w('Choose a category…')}</option>
      {value && !facets?.categories.some((c) => c.code === value) && <option value={value}>{value}</option>}
      {facets?.categories.map((c) => <option key={c.code} value={c.code}>{`${categoryName(c, 'th')} (${c.count})`}</option>)}
    </Select>
  );
}

export function LinkPicker({ value, onChange, label }: { value: string; onChange: (l: string) => void; label: string }) {
  const w = useSay(), parsed = parseLink(value);
  const [kind, setKind] = useState<LinkKind>(parsed.kind), [open, setOpen] = useState(false), [typed, setTyped] = useState(parsed.kind === 'url' ? parsed.value : '');
  const mine = useRef(value);
  useEffect(() => { if (value !== mine.current) { mine.current = value; setKind(parsed.kind); if (parsed.kind === 'url') setTyped(parsed.value); } }, [value]);   // eslint-disable-line react-hooks/exhaustive-deps
  const set = (l: string) => { mine.current = l; onChange(l); };
  const sku = kind === 'sku' ? parsed.value : '', item = useItems(sku ? [sku] : [])[sku];
  const choose = (k: LinkKind) => { setKind(k); if (k === 'sku') { set(''); setOpen(true); } else if (k === 'cat' || k === 'url') { set(''); setTyped(''); } else set(k); };
  const bad = kind === 'url' && !!typed.trim() && !toUrlLink(typed);
  return (
    <div className="col gap-6">
      <Field label={label}><Select value={kind} onChange={(e) => choose(e.target.value as LinkKind)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{w(l)}</option>)}</Select></Field>
      {kind === 'cat' && <CategorySelect value={parsed.kind === 'cat' ? parsed.value : ''} onChange={(c) => set(c ? `cat:${c}` : '')} />}
      {kind === 'sku' && <button type="button" className="sfb-pickbtn" onClick={() => setOpen(true)}>{sku ? <><ProductImage src={item?.image_url} alt="" /><span>{item === null ? w('This product is not on sale now') : item?.name ?? sku}</span></> : <><Plus size={16} /> {w('Choose a product')}</>}</button>}
      {kind === 'url' && <>
        <Input aria-label={w('Web address')} placeholder="https://…" inputMode="url" value={typed} onChange={(e) => { setTyped(e.target.value); const l = toUrlLink(e.target.value); if (l || !e.target.value.trim()) set(l); }} />
        {bad && <span className="hint sfb-bad" role="alert">{w('This is not a web address yet, for example https://line.me/…')}</span>}
      </>}
      {kind !== '' && !value && kind !== 'url' && <span className="hint">{w('Not chosen yet, so a tap does nothing.')}</span>}
      {open && <ProductDialog one={sku} onClose={() => setOpen(false)} onOne={(s) => { set(`sku:${s}`); setOpen(false); }} />}
    </div>
  );
}

/** Search in the shop's products. One product (`onOne`) or several (`onMany`, in the order they were chosen). */
export function ProductDialog({ one, many, onOne, onMany, onClose }: { one?: string; many?: string[]; onOne?: (sku: string) => void; onMany?: (skus: string[]) => void; onClose: () => void }) {
  const w = useSay(), [q, setQ] = useState(''), [cat, setCat] = useState(''), text = useDebounced(q.trim(), 300);
  const [st, setSt] = useState<{ items: ShopItem[]; total: number; loading: boolean; error: string | null }>({ items: [], total: 0, loading: true, error: null });
  const [chosen, setChosen] = useState<string[]>(many ?? []), req = useRef(0);
  const load = (offset: number) => {
    const id = ++req.current; setSt((s) => ({ ...s, loading: true, error: null }));
    shop.catalog({ search: text, category: cat, limit: 30, offset, sort: text ? 'name' : 'recommended' })
      .then((r) => { if (id === req.current) setSt((s) => ({ items: offset ? [...s.items, ...r.items] : r.items, total: r.total, loading: false, error: null })); })
      .catch((e: Error) => { if (id === req.current) setSt((s) => ({ ...s, loading: false, error: e.message })); });
  };
  useEffect(() => load(0), [text, cat]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tap = (sku: string) => { if (onOne) return onOne(sku); return setChosen((c) => (c.includes(sku) ? c.filter((x) => x !== sku) : c.length >= MAX_PICKS ? c : [...c, sku])); };
  return (
    <Modal size="lg" title={w(onMany ? 'Choose products' : 'Choose a product')} desc={onMany ? w('Press the products in the order they should appear (at most {n}).', { n: MAX_PICKS }) : undefined} onClose={onClose}
      footer={onMany && <><span className="grow muted">{w('{n} chosen', { n: chosen.length })}</span><Button onClick={onClose}>{w('Cancel')}</Button><Button variant="primary" onClick={() => onMany(chosen)}>{w('Use these products')}</Button></>}>
      <div className="col">
        <div className="sfb-search"><SearchBox value={q} onChange={setQ} placeholder={w('Search name, brand or SKU')} /><CategorySelect value={cat} onChange={setCat} label={w('Category')} none={w('All categories')} /></div>
        {st.error && <ErrText>{st.error}</ErrText>}
        <div className="sfb-products">
          {st.items.map((x) => {
            const n = chosen.indexOf(x.sku_code), on = onOne ? one === x.sku_code : n >= 0;
            return <button key={x.sku_code} type="button" className={cx('sfb-product', on && 'on')} aria-pressed={on} onClick={() => tap(x.sku_code)}><ProductImage src={x.image_url} alt="" /><b>{x.name}</b><span>{baht(x.price)}{!x.available && ` · ${w('sold out')}`}</span>{on && <i>{onOne ? <Check size={14} /> : n + 1}</i>}</button>;
          })}
        </div>
        {st.loading && <Skeleton h={80} />}
        {!st.loading && !st.items.length && !st.error && <Empty title={w('No product found')} hint={w('Try another word or category.')} />}
        {!st.loading && st.items.length < st.total && <Button onClick={() => load(st.items.length)}>{w('Show more')}</Button>}
      </div>
    </Modal>
  );
}

/** The chosen products of a part: their order, removing one, adding more. */
export function PickedProducts({ skus, onChange }: { skus: string[]; onChange: (skus: string[]) => void }) {
  const w = useSay(), [open, setOpen] = useState(false), items = useItems(skus), [over, setOver] = useState<number | null>(null), list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => skus.map((id) => ({ id })), [skus]);
  const move = (id: string, to: number) => onChange(moveTo(rows, id, to).map((x) => x.id));
  return (
    <div className="col gap-6">
      <ul className="sfb-list" ref={list}>
        {skus.map((s, i) => (
          <li key={s} data-sort={s} className={cx('sfb-row', over === i && 'line-top', over === skus.length && i === skus.length - 1 && 'line-end')}>
            <button type="button" className="sfb-grip" aria-label={w('Move {name}: drag, or use the arrow keys', { name: items[s]?.name ?? s })} onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); move(s, i + d); } }}
              onPointerDown={(e) => startDrag(e, { others: () => [...list.current!.querySelectorAll<HTMLElement>('[data-sort]')].filter((n) => n.dataset.sort !== s), onOver: (x) => setOver(x === null || x === i ? null : x > i ? x + 1 : x), onDrop: (x) => move(s, x) })}><GripVertical size={15} /></button>
            <ProductImage src={items[s]?.image_url} alt="" />
            <span className="grow">{items[s]?.name ?? s}{items[s] === null && <em>{w('not on sale now, customers do not see it')}</em>}</span>
            <button type="button" className="sfb-ic" aria-label={w('Move up')} disabled={i === 0} onClick={() => move(s, i - 1)}><ArrowUp size={14} /></button>
            <button type="button" className="sfb-ic" aria-label={w('Move down')} disabled={i === skus.length - 1} onClick={() => move(s, i + 1)}><ArrowDown size={14} /></button>
            <button type="button" className="sfb-ic" aria-label={w('Remove')} onClick={() => onChange(skus.filter((x) => x !== s))}><Trash2 size={14} /></button>
          </li>
        ))}
      </ul>
      <Button onClick={() => setOpen(true)}><Plus size={15} /> {w(skus.length ? 'Add or remove products' : 'Choose products')}</Button>
      {open && <ProductDialog many={skus} onClose={() => setOpen(false)} onMany={(x) => { onChange(x); setOpen(false); }} />}
    </div>
  );
}

/** Which categories are shown. Nothing chosen = all of them, in the shop's own order. */
export function CategoryPicks({ codes, onChange }: { codes: string[]; onChange: (codes: string[]) => void }) {
  const w = useSay(), { facets } = useFacets(), all = !codes.length;
  return (
    <fieldset className="sfb-checks"><legend>{w('Which categories')}</legend>
      <label className="check"><input type="radio" checked={all} onChange={() => onChange([])} />{w('All categories')}</label>
      <label className="check"><input type="radio" checked={!all} onChange={() => { const f = facets?.categories[0]; if (all && f) onChange([f.code]); }} />{w('Only the ones I choose')}</label>
      {!all && <div className="sfb-chips">{facets?.categories.map((c) => { const n = codes.indexOf(c.code); return <button key={c.code} type="button" className={cx(n >= 0 && 'on')} aria-pressed={n >= 0} disabled={n >= 0 && codes.length === 1} onClick={() => onChange(n >= 0 ? codes.filter((x) => x !== c.code) : [...codes, c.code])}>{n >= 0 && <i>{n + 1}</i>}{categoryName(c, 'th')}</button>; })}</div>}
    </fieldset>
  );
}
