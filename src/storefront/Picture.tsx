// One banner or one card: a picture, or a coloured area with words. The whole of it is one button when it leads somewhere.
import { type CSSProperties, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from '../lib/util';
import { useT } from '../shop/i18n';
import { useEdit, Words } from './edit';
import { inkOn, isImage, type CardProps, type Item } from './model';

export function Picture({ block, x, look, eager, className, onOpen }: { block: string; x: Item; look: CardProps['look']; eager?: boolean; className?: string; onOpen: (link: string) => void }) {
  const edit = useEdit(), t = useT();
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [x.image]);
  const pic = isImage(x.image) && !bad, over = look === 'over' || look === 'image';
  const own: CSSProperties = x.bg ? { background: x.bg, color: x.ink === 'light' ? '#fff' : x.ink === 'dark' ? '#15181d' : inkOn(x.bg) } : x.ink === 'light' ? { color: '#fff' } : x.ink === 'dark' ? { color: '#15181d' } : {};
  // words on a picture are white on a dark shade unless staff chose dark ones (then the shade is white)
  const words = look !== 'image' || (!pic && !!x.title);
  const hasWords = words && !!(x.title || x.text || x.button || (edit && edit.selected === block && edit.item === x.id));
  const inner = <>
    {pic ? <img src={x.image} alt={hasWords ? '' : x.title} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setBad(true)} draggable={false} /> : over ? null : <span className="sf-noimg" aria-hidden />}
    {hasWords && (
      <span className={cx('sf-words', pic && over && 'shade', pic && over && x.ink === 'dark' && 'bright')}>
        <Words as="b" block={block} item={x.id} name="title" value={x.title} />
        {look !== 'image' && <Words block={block} item={x.id} name="text" value={x.text} className="sf-sub" />}
        {look !== 'image' && x.button && <span className="sf-cta"><Words block={block} item={x.id} name="button" value={x.button} /> <ChevronRight size={14} aria-hidden /></span>}
      </span>
    )}
  </>;
  const cls = cx('sf-pic', className, look, `tone-${x.tone}`, pic ? 'has-img' : 'no-img', edit && !x.on && 'off', edit && x.sample && 'sample');
  const tag = { 'data-item': x.id, 'data-sample': edit && x.sample ? edit.hint('sample') : undefined, className: cls, style: own };
  return x.link && !edit ? <button type="button" {...tag} aria-label={!hasWords && !x.title ? t('home.seeAll') : undefined} onClick={() => onOpen(x.link)}>{inner}</button> : <div {...tag}>{inner}</div>;
}
