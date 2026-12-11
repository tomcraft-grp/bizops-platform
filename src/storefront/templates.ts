// Ready-made pages and the parts that can be added. Everything is built from the blocks of model.ts. The example texts promise nothing (no prices, no discounts)
// and are marked `sample`: a customer never sees one, it only shows staff where their own words go.
import { BlockType, Block, clone, hasOwnContent, Item, Look, newBlock, newItem, Storefront, defaultStorefront } from './model';

const sample = (o: Partial<Item>) => newItem({ sample: true, ...o });

// ---------------------------------------------------------------- the component library
export interface LibraryPart { key: string; name: string; desc: string; thumb: string; make: () => Block[] }
export const LIBRARY: LibraryPart[] = [
  { key: 'hero', name: 'Big banner', desc: 'One large picture to announce something', thumb: 'hero', make: () => [newBlock('banners', { props: { size: 'l', width: 'edge', auto: false, items: [sample({ title: 'Your headline here', text: 'Add a picture or type your own words', button: 'See products', link: 'shop', tone: 'blue' })] } })] },
  { key: 'slides', name: 'Banner slideshow', desc: 'Several pictures that change by themselves', thumb: 'slides', make: () => [newBlock('banners', { props: { items: [
    sample({ title: 'First banner', text: 'Add a picture or type your own words', link: 'new', tone: 'blue' }), sample({ title: 'Second banner', text: 'Drag to change the order', link: 'shop', tone: 'peach' }), sample({ title: 'Third banner', text: 'Add as many as you like', link: 'shop', tone: 'mint' })] } })] },
  { key: 'productSlide', name: 'Products in a row', desc: 'Products that slide sideways', thumb: 'productSlide', make: () => [newBlock('products', { props: { source: 'newest', layout: 'slide' } })] },
  { key: 'productGrid', name: 'Products in a grid', desc: 'Products side by side, several rows', thumb: 'productGrid', make: () => [newBlock('products', { props: { source: 'popular', layout: 'grid', count: 6 } })] },
  { key: 'picked', name: 'Products I choose', desc: 'Pick the products yourself', thumb: 'picked', make: () => [newBlock('products', { props: { source: 'pick', layout: 'slide' } })] },
  { key: 'categories', name: 'Category buttons', desc: 'Shortcuts to each product category', thumb: 'categories', make: () => [newBlock('categories', { props: { layout: 'grid', shape: 'square' } })] },
  { key: 'promo', name: 'Promotion cards', desc: 'Large cards with words and a button', thumb: 'promo', make: () => [newBlock('cards', { props: { look: 'over', size: 'm', items: [
    sample({ title: 'First card', text: 'Write your message here', button: 'See more', link: 'shop', tone: 'peach' }), sample({ title: 'Second card', text: 'Write your message here', button: 'See more', link: 'shop', tone: 'lilac' })] } })] },
  { key: 'images', name: 'Picture cards', desc: 'Pictures only; a tap opens a page', thumb: 'images', make: () => [newBlock('cards', { props: { look: 'image', size: 's', layout: 'grid', items: [sample({ title: 'Picture 1', tone: 'mint', link: 'shop' }), sample({ title: 'Picture 2', tone: 'sand', link: 'shop' })] } })] },
  { key: 'campaign', name: 'Campaign', desc: 'A big banner with the products of the campaign under it', thumb: 'campaign', make: () => [
    newBlock('banners', { bg: 'tint', props: { size: 'm', width: 'card', auto: false, items: [sample({ title: 'Name of the campaign', text: 'Tell customers what it is about', tone: 'lilac' })] } }),
    newBlock('products', { props: { source: 'pick', layout: 'slide' } })] },
  { key: 'notice', name: 'Notice bar', desc: 'One line of important news', thumb: 'notice', make: () => [newBlock('notice')] },
  { key: 'info', name: 'Shop information', desc: 'Opening hours, how to order, contact', thumb: 'info', make: () => [newBlock('info', { bg: 'grey' })] },
  { key: 'free', name: 'Text, picture and button', desc: 'Write anything you like', thumb: 'free', make: () => [newBlock('info', { props: { align: 'center' } })] },
];
/** Parts of the app itself: they fill themselves in. Each can be on the page once. */
export const BUILT_IN: { type: BlockType; name: string; desc: string; thumb: string }[] = [
  { type: 'search', name: 'Search box', desc: 'Finds products by name', thumb: 'search' },
  { type: 'auto', name: 'Automatic banners', desc: 'Made from the newest product, free delivery and rewards', thumb: 'slides' },
  { type: 'member', name: 'Greeting, wallet and points', desc: 'The name of the customer, their money and points', thumb: 'member' },
  { type: 'quick', name: 'Shortcut buttons', desc: 'Orders, rewards, addresses, help', thumb: 'quick' },
  { type: 'recent', name: 'Recent orders', desc: 'Each customer sees their own last orders', thumb: 'recent' },
  { type: 'all', name: 'See all products button', desc: 'Opens the product list', thumb: 'all' },
];
export const isBuiltIn = (t: BlockType) => BUILT_IN.some((x) => x.type === t);
/** The name staff see for a block (its own title when it has one). */
export const BLOCK_NAME: Record<BlockType, string> = {
  search: 'Search box', auto: 'Automatic banners', member: 'Greeting, wallet and points', quick: 'Shortcut buttons', recent: 'Recent orders', all: 'See all products button',
  banners: 'Banners', products: 'Products', categories: 'Category buttons', cards: 'Cards', notice: 'Notice bar', info: 'Text and picture',
};

// ---------------------------------------------------------------- ready-made pages
export interface Template { key: string; name: string; desc: string; look: Look; blocks: () => Block[] }
const products = (source: 'newest' | 'featured' | 'popular', layout: 'slide' | 'grid' = 'slide', count = 8, bg: 'none' | 'tint' | 'grey' = 'none') => newBlock('products', { bg, props: { source, layout, count } });
export const TEMPLATES: Template[] = [
  { key: 'original', name: 'Original', desc: 'The page of the app before any change', look: { brand: '', corners: 'soft' }, blocks: () => defaultStorefront().blocks },
  { key: 'clean', name: 'Clean shop', desc: 'Search, one banner, categories and products', look: { brand: '', corners: 'soft' }, blocks: () => [
    newBlock('search'), newBlock('banners', { props: { width: 'card', items: [sample({ title: 'Welcome to our shop', text: 'Type your own greeting here', button: 'See products', link: 'shop', tone: 'blue' })] } }),
    newBlock('quick'), newBlock('categories', { props: { layout: 'grid', shape: 'circle' } }), products('featured'), products('newest', 'grid', 6), newBlock('member'), newBlock('all')] },
  { key: 'modern', name: 'Modern shop', desc: 'Full-width slideshow and large product pictures', look: { brand: '#111827', corners: 'round' }, blocks: () => [
    newBlock('banners', { props: { size: 'l', width: 'edge', items: [sample({ title: 'Your first picture', text: 'Use a large, bright picture', button: 'Shop now', link: 'shop', tone: 'ink' }), sample({ title: 'New arrivals', text: 'Use a large, bright picture', button: 'See more', link: 'new', tone: 'sand' })] } }),
    newBlock('search'), newBlock('categories', { props: { shape: 'square' } }), products('newest', 'slide', 8, 'grey'), newBlock('member'), newBlock('quick'), products('popular', 'grid', 6), newBlock('recent'), newBlock('all')] },
  { key: 'promo', name: 'Promotions first', desc: 'Notice bar, slideshow and promotion cards at the top', look: { brand: '#d6336c', corners: 'soft' }, blocks: () => [
    newBlock('notice'), newBlock('search'), newBlock('banners', { props: { size: 'm', items: [sample({ title: 'Your promotion here', text: 'Say what it is and when it ends', button: 'See more', link: 'shop', tone: 'peach' }), sample({ title: 'Another promotion', text: 'Say what it is and when it ends', button: 'See more', link: 'shop', tone: 'lilac' })] } }),
    newBlock('cards', { props: { look: 'over', size: 's', layout: 'grid', items: [sample({ title: 'Promotion 1', tone: 'mint', link: 'shop' }), sample({ title: 'Promotion 2', tone: 'sand', link: 'shop' })] } }),
    products('featured', 'slide', 8, 'tint'), newBlock('member'), newBlock('quick'), newBlock('categories'), products('popular'), newBlock('all')] },
  { key: 'minimal', name: 'Minimal', desc: 'Only what is needed: search, categories, products', look: { brand: '#15181d', corners: 'square' }, blocks: () => [
    newBlock('search'), newBlock('categories'), products('newest', 'grid', 8), newBlock('member'), newBlock('all')] },
  { key: 'showcase', name: 'Product showcase', desc: 'Products first, in several groups', look: { brand: '#0f766e', corners: 'soft' }, blocks: () => [
    newBlock('search'), products('featured', 'grid', 4), products('newest', 'slide', 8, 'tint'), newBlock('categories', { props: { layout: 'grid', shape: 'square' } }), products('popular', 'grid', 6),
    newBlock('info', { bg: 'grey' }), newBlock('member'), newBlock('quick'), newBlock('recent'), newBlock('all')] },
];

/**
 * Puts a ready-made page in place of the current one. `keep` (the normal choice): the pictures, texts and chosen products staff made are used in the new page where it has a
 * place for them; what finds no place stays at the end, hidden. Nothing of theirs is lost.
 */
export function applyTemplate(cur: Storefront, look: Look, blocks: Block[], keep: boolean): Storefront {
  const next = clone(blocks);
  if (!keep) return { look: { ...look }, blocks: next };
  const mine = cur.blocks.filter(hasOwnContent).map(clone), used = new Set<string>();
  const out = next.map((b): Block => {
    if (b.type === 'products' || b.type === 'categories') return b;                 // these fill themselves; a hand-made choice is added below
    const m = mine.find((x) => x.type === b.type && !used.has(x.id)); if (!m) return b;
    used.add(m.id);
    const base = { ...b, id: m.id, on: m.on, from: m.from, to: m.to, hide: m.hide };
    // the place, the size and the style come from the new page, the content from the old one
    if (b.type === 'banners' && m.type === 'banners') return { ...base, type: 'banners', props: { ...b.props, items: m.props.items.filter((i) => !i.sample) } };
    if (b.type === 'cards' && m.type === 'cards') return { ...base, type: 'cards', props: { ...b.props, title: m.props.title, items: m.props.items.filter((i) => !i.sample) } };
    return { ...base, type: m.type, props: m.props } as Block;
  });
  const ids = new Set(out.map((b) => b.id));
  const rest = mine.filter((m) => !used.has(m.id)).map((m) => ({ ...m, on: false, id: ids.has(m.id) ? `${m.id}x` : m.id }) as Block);
  return { look: { ...look }, blocks: [...out, ...rest] };
}
