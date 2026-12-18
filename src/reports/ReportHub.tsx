// Reports → "All reports": every report of the back office in one place, grouped by the question it answers (sales, money, who owes what, stock).
// It only LINKS to the reports where they already live (Reports tabs, Accounting, Daily expenses, Receivables, Inventory, Profit), so no figure is
// computed twice. A person sees only the reports their role may open (the same permissions as those pages).
import { Link } from 'react-router-dom';
import { BarChart3, Boxes, ChevronRight, HandCoins, Landmark } from 'lucide-react';
import type { ReactNode } from 'react';
import { useDB } from '../domain/store';
import { currentUser, hasPerm, userPerms } from '../domain/core';
import { Card, Tx } from '../ui/kit';

export interface HubReport { title: string; desc: string; to: string; perm: string }
export interface HubGroup { title: string; icon: ReactNode; items: HubReport[] }

/** perm '' = open to every back-office user (the page itself decides, e.g. Daily expenses by the expense role in the database) */
export const REPORT_GROUPS: HubGroup[] = [
  { title: 'Sales', icon: <BarChart3 size={18} />, items: [
    { title: 'Daily: yesterday → today → now', desc: 'One day: opening, movements and closing of cash, receivables, stock and payables, with the day\'s sales.', to: '/reports?tab=daily', perm: 'reports:view' },
    { title: 'Sales', desc: 'Orders, gross sales, discounts, returns and net sales by day and channel.', to: '/reports?tab=sales', perm: 'reports:view' },
    { title: 'Sales by channel', desc: 'Where customers came from: visits, sign-ups, orders and revenue per channel and campaign.', to: '/reports?tab=channels', perm: 'reports:view' },
    { title: 'Profit engine', desc: 'Profit by product, channel and order after every cost.', to: '/profit', perm: 'profit:view' },
  ] },
  { title: 'Money', icon: <Landmark size={18} />, items: [
    { title: 'Profit & loss', desc: 'Revenue, cost of sales, expenses and net profit for a period.', to: '/accounting?tab=pl', perm: 'accounting:view' },
    { title: 'Balance sheet', desc: 'What the business owns and owes on a day.', to: '/accounting?tab=bs', perm: 'accounting:view' },
    { title: 'Cash flow', desc: 'Where cash came from and where it went.', to: '/accounting?tab=cashflow', perm: 'accounting:view' },
    { title: 'Trial balance', desc: 'Every account\'s debit and credit balance.', to: '/accounting?tab=tb', perm: 'accounting:view' },
    { title: 'General ledger', desc: 'Every posting of one account.', to: '/accounting?tab=gl', perm: 'accounting:view' },
    { title: 'VAT', desc: 'Output and input VAT by document.', to: '/accounting?tab=vat', perm: 'accounting:view' },
    { title: 'Expense reports', desc: 'Daily expenses by category, payee and payment method.', to: '/expenses?tab=reports', perm: '' },
    { title: 'Bank & cash books', desc: 'The balance and every movement of each bank account and cash wallet.', to: '/payments?tab=banks', perm: 'receivables:view' },
  ] },
  { title: 'Who owes what', icon: <HandCoins size={18} />, items: [
    { title: 'Receivables aging', desc: 'What each customer owes, by days past their credit terms.', to: '/reports?tab=ar', perm: 'reports:view' },
    { title: 'Outstanding & aging', desc: 'Customer balances, opening balances and payments received.', to: '/receivables', perm: 'receivables:view' },
    { title: 'Payables aging', desc: 'What the business owes each supplier, by days past due.', to: '/reports?tab=ap', perm: 'reports:view' },
  ] },
  { title: 'Stock', icon: <Boxes size={18} />, items: [
    { title: 'Inventory valuation', desc: 'Stock value at cost by warehouse and type.', to: '/reports?tab=inventory', perm: 'finance:cost' },
    { title: 'Inventory & COGS', desc: 'Stock movements and cost of goods sold for a period.', to: '/accounting?tab=inv', perm: 'accounting:view' },
    { title: 'Stock on hand', desc: 'Quantity of each product per warehouse, and its history.', to: '/inventory', perm: 'inventory:view' },
  ] },
];

/** The groups and reports a person with these permissions may open (empty groups left out). */
export function visibleGroups(perms: string[]): HubGroup[] {
  return REPORT_GROUPS.map((g) => ({ ...g, items: g.items.filter((r) => !r.perm || hasPerm(perms, r.perm)) })).filter((g) => g.items.length > 0);
}

export function ReportHub() {
  const db = useDB();
  const groups = visibleGroups(userPerms(db, currentUser(db)));
  return (
    <div className="rep-hub" data-testid="report-hub">
      {groups.map((g) => (
        <Card key={g.title} title={<span className="row gap-8">{g.icon}<Tx>{g.title}</Tx></span>}>
          <ul className="rep-list">
            {g.items.map((r) => (
              <li key={r.to}>
                <Link to={r.to} className="rep-link" data-testid="report-link">
                  <span className="grow"><b><Tx>{r.title}</Tx></b><span className="muted"><Tx>{r.desc}</Tx></span></span>
                  <ChevronRight size={16} aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
