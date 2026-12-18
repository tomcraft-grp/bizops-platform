// Canonical domain model. Everything here lives in one in-browser "database" (DB).
// The shape deliberately mirrors the planned production schema: ledgers are append-only,
// balances are projections, snapshots are stored on transactions.

export type ID = string;
export type ChannelCode = 'POS' | 'LINE' | 'SHOPEE' | 'LAZADA' | 'TIKTOK' | 'LINEMAN';
export type Station = 'kitchen' | 'beverage';
export type ProductKind = 'resale' | 'finished' | 'menu' | 'material' | 'packaging' | 'wip';
export type PayMethod = 'cash' | 'transfer' | 'qr' | 'card' | 'other';
export type OrderStatus =
  | 'new' | 'confirmed' | 'preparing' | 'packed' | 'ready' | 'shipped' | 'completed' | 'cancelled' | 'returned';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery' | 'online' | 'wholesale';

export interface Org {
  name: string; legalName: string; taxId: string; address: string; phone: string;
  vatRate: number; vatRegistered: boolean; currency: 'THB';
  /** the warehouse that stock bought as a daily expense arrives in when this device posts it (else the central warehouse) */
  expenseWarehouseId?: string;
  /** this device is the accounting device: the ledger queue is posted here automatically (wallet/glAutoPost.ts) */
  glAutoPost?: boolean;
  costingMethod: 'WAC'; allowNegativeStock: boolean; allocateOpex: 'none' | 'revenue';
  receiptFooter: string; promptPayId: string; pointValue: number;
  fiscalYearStart: string; accountingBasis: 'accrual' | 'cash'; taxInclusivePricing: boolean; defaultTaxCode: string; requireJournalApproval: boolean;
}
export interface Branch { id: ID; code: string; name: string; type: 'store' | 'kitchen' | 'online'; defaultWarehouseId: ID; address: string }
export interface Warehouse { id: ID; code: string; name: string; branchId: ID; kind: 'store' | 'central' | 'kitchen' }

export interface Role { id: ID; name: string; description: string; permissions: string[]; system: boolean }
export interface User { id: ID; name: string; email: string; roleId: ID; branchIds: ID[]; active: boolean; color: string; lastLogin?: string }

export interface Customer {
  id: ID; code: string; name: string; phone: string; email?: string; lineUserId?: string;
  group: 'retail' | 'wholesale' | 'vip' | 'staff'; creditLimit: number; creditDays: number;
  consent: { pdpa: boolean; marketing: boolean; at: string }; createdAt: string; note?: string;
  birthday?: string; address?: string;
}

export interface ModifierOption {
  name: string; priceDelta: number;
  add?: { productId: ID; qty: number }[];
  replace?: { from: ID; to: ID };
}
export interface ModifierGroup { name: string; required?: boolean; options: ModifierOption[] }

export interface Product {
  id: ID; sku: string; name: string; category: string; kind: ProductKind; unit: string;
  price: number; channelPrices: Partial<Record<ChannelCode, number>>; barcode?: string;
  active: boolean; emoji: string; color: string; stdCost: number;
  levels: Record<ID, { min: number; max: number }>; // per-warehouse reorder levels
  station?: Station | null; supplierId?: ID; bomId?: ID; modifiers?: ModifierGroup[];
  trackLot?: boolean; mediaIds: ID[]; description?: string; listingMap?: Partial<Record<ChannelCode, string>>;
  legacySku?: string; // the code this product had before the automatic SKU system (kept for history, search and audit)
  brand?: string; createdAt?: string; // optional so products saved before these fields existed stay valid; createdAt is set when a product is created or first pulled
  categoryId?: string; // id in the central category list (product_categories); `category` then holds its name as a display copy for older readers
}

// ---------- inventory
export type MoveType =
  | 'opening' | 'receipt' | 'sale' | 'backflush' | 'adjust' | 'count' | 'transfer_out' | 'transfer_in'
  | 'prod_issue' | 'prod_output' | 'waste' | 'return_in' | 'return_out';
export interface Movement {
  id: ID; ts: string; productId: ID; warehouseId: ID; qty: number; unitCost: number; value: number;
  type: MoveType; refType: string; refId: ID; note?: string; lot?: string; expiry?: string; userId: ID;
}
export interface Balance { qty: number; value: number; lastCost: number }
export interface TransferLine { productId: ID; qty: number; receivedQty: number; unitCost: number; value: number; valueReceived: number; shortClosed?: number }
export interface Transfer {
  id: ID; no: string; fromWh: ID; toWh: ID; status: 'in_transit' | 'partial' | 'received' | 'closed_short';
  lines: TransferLine[]; createdAt: string; receivedAt?: string; note?: string; createdBy: ID;
}
export interface StockCount {
  id: ID; no: string; warehouseId: ID; createdAt: string; status: 'open' | 'posted';
  lines: { productId: ID; systemQty: number; countedQty: number | null }[]; postedAt?: string; note?: string;
}

// ---------- purchasing
export interface Supplier {
  id: ID; code: string; name: string; contact: string; phone: string; email?: string;
  termsDays: number; taxId?: string; vatable: boolean; rating: number; productIds: ID[];
  /** the bank account / cash wallet this supplier is usually paid from (offered first when paying it); optional so older books stay valid */
  payFrom?: { kind: 'bank' | 'cash'; id: string };
}
/** The real account a payment leaves from: a bank account or cash wallet (Supabase records) and the chart-of-accounts code its money posts to. */
export interface PayFrom { kind: 'bank' | 'cash'; id: string; label: string; code: string }
/** `discountPct` (0-100, optional): the supplier's discount on this line; the stock value and the payable use the price after it */
export interface POLine { productId: ID; qty: number; unitCost: number; receivedQty: number; discountPct?: number }
export interface POEvent { ts: string; by: ID; action: 'created' | 'edited' | 'approved' | 'received' | 'receipt_reversed' | 'closed' | 'cancelled'; note?: string }
export interface PurchaseOrder {
  id: ID; no: string; supplierId: ID; warehouseId: ID; status: 'draft' | 'sent' | 'partial' | 'received' | 'closed' | 'cancelled';
  lines: POLine[]; createdAt: string; expectedAt?: string; note?: string; createdBy: ID;
  /** who approved (sent) it and when; an optional stamp, never a gate: a one-person shop can approve its own order */
  approvedBy?: ID; approvedAt?: string;
  /** why it was closed short or cancelled, and the history of the order (older orders have none) */
  closedReason?: string; history?: POEvent[];
}
export interface GRNLine { productId: ID; qty: number; unitCost: number; landedUnit: number; lot?: string; expiry?: string; discountPct?: number }
/** A goods receipt that was reversed: the stock went out at the CURRENT average, the receipt journal was mirrored, and the difference (receipt value less what left) went to the inventory adjustment account. */
export interface GRNReversal { ts: string; by: ID; reason: string; journalId?: ID; diffJournalId?: ID; stockDiff: number }
export interface GoodsReceipt {
  id: ID; no: string; poId: ID; supplierId: ID; warehouseId: ID; ts: string; lines: GRNLine[];
  freight: number; handling: number; invoiceNo: string; invoiceId: ID; journalId?: ID; createdBy: ID;
  reversal?: GRNReversal;
}
export interface SupplierInvoice {
  id: ID; no: string; supplierId: ID; poId?: ID; grnId?: ID; invoiceNo: string; date: string; dueDate: string;
  net: number; vat: number; landed: number; amount: number; paid: number; creditNotes: number;
  status: 'open' | 'partial' | 'paid' | 'void';      // void: its goods receipt was reversed, nothing is owed on it any more
}
export interface SupplierPayment {
  id: ID; no: string; supplierId: ID; ts: string; amount: number; method: PayMethod | 'deposit';
  allocations: { invoiceId: ID; amount: number }[]; deposit: number; note?: string; journalId?: ID;
  /** the bank account / cash wallet it was paid from (payments recorded before this existed went to the ledger's bank or cash account) */
  payFrom?: PayFrom;
  reversal?: { ts: string; by: ID; reason: string; journalId?: ID };
  /** paid from a bank account: its movement in the central bank book (sent by this device, see src/finance/bankSync.ts) */
  bank?: BankSync;
  /** paid from a cash wallet: its movement in the central cash book (`bankId` holds the wallet) */
  cash?: BankSync;
}
/** A movement of money made on this device that the central bank book must also hold. `key` is made once, so sending it again never moves the money twice. */
export interface BankSync {
  key: string; bankId: string; state: 'pending' | 'done' | 'failed' | 'skipped'; txnNo?: string; error?: string;
  /** the payment / receipt was cancelled here: its movement is taken back in the book too */
  undo?: 'pending' | 'done' | 'failed'; undoError?: string;
}
export interface SupplierReturn {
  id: ID; no: string; supplierId: ID; warehouseId: ID; ts: string; reason: string;
  lines: { productId: ID; qty: number; unitCost: number }[]; amount: number; vat?: number; invoiceId?: ID;
  /** what the credit note took off which invoices, and the part that no invoice could take (an already paid invoice): kept as a supplier deposit */
  applied?: { invoiceId: ID; amount: number }[]; deposit?: number;
}

// ---------- BOM & production
export interface BomComponent {
  productId: ID; qty: number; role: 'material' | 'packaging' | 'consumable'; // qty is always in the product's stock unit
  wastePct?: number; entry?: { qty: number; unit: string; factor: number }; // entry: how it was typed in another unit (qty = entry.qty × factor)
}
export interface BomVersion {
  version: number; status: 'draft' | 'active' | 'retired'; effectiveFrom: string; effectiveTo?: string;
  yieldQty: number; components: BomComponent[]; laborCost: number; overheadCost: number; notes?: string; createdAt: string;
  laborKnown?: boolean; overheadKnown?: boolean; // false = nobody knows the cost yet (it is not 0); absent = as entered
  otherCosts?: { kind: 'utilities' | 'other'; label: string; amount: number }[];
}
export interface Bom {
  id: ID; productId: ID; name: string; type: 'manufacturing' | 'recipe' | 'packaging' | 'assembly'; versions: BomVersion[];
  status?: 'active' | 'inactive' | 'archived'; // absent = active
}
export interface ProductionBatch { ts: string; outputQty: number; wasteQty: number; materialCost: number; conversionCost: number; wasteCost: number; unitCost: number; journalId?: ID }
export interface CostElems { materials: number; labor: number; overhead: number }
/** stockDiff: what today's average cost took out of stock less (+) or more (−) than the value received (posted to the material variance) */
export interface ProductionReversal { ts: string; userId: ID; reason: string; journalId?: ID; stockDiff?: number }
export interface MaterialIssue {
  id: ID; no: string; ts: string; userId: ID; lines: { productId: ID; warehouseId: ID; qty: number; unitCost: number; value: number; movementId: ID; unknownCost?: boolean }[];
  value: number; journalId?: ID; reversal?: ProductionReversal;
}
export interface MaterialReturn {
  id: ID; no: string; ts: string; userId: ID; lines: { productId: ID; warehouseId: ID; qty: number; unitCost: number; value: number; movementId: ID }[];
  value: number; reason: string; journalId?: ID; reversal?: ProductionReversal;
}
/** Material an entry took out of the order, in quantity and in actual cost */
export interface ConsumedLine { productId: ID; qty: number; value: number }
export interface ConversionEntry { id: ID; ts: string; userId: ID; kind: 'labor' | 'overhead' | 'utilities' | 'other'; amount: number; note?: string; journalId?: ID; reversal?: ProductionReversal }
export interface LossEntry { id: ID; ts: string; userId: ID; amount: number; cost: CostElems; consumed?: ConsumedLine[]; note: string; journalId?: ID; reversal?: ProductionReversal }
export interface GoodsProduced {
  id: ID; no: string; ts: string; userId: ID; warehouseId: ID; good: number; rejected: number; cost: CostElems; goodValue: number; rejectedValue: number; unitCost: number;
  consumed?: ConsumedLine[]; variance?: CostElems; // consumed: all the material it took; variance: the part of it (and of labour, overhead) that a final receipt posted as a variance
  final: boolean; note?: string; movementId?: ID; journalId?: ID; reversal?: ProductionReversal;
}
export interface ProductionOrder {
  id: ID; no: string; bomId: ID; productId: ID; warehouseId: ID; plannedQty: number;
  status: 'draft' | 'planned' | 'approved' | 'in_progress' | 'partially_completed' | 'completed' | 'cancelled';
  snapshot: BomVersion; createdAt: string; completedAt?: string; batches: ProductionBatch[]; note?: string; createdBy: ID;
  // Orders made or approved by domain/production.ts (an order saved before it has none of these, and `batches` instead)
  dueAt?: string; issues?: MaterialIssue[]; conversions?: ConversionEntry[]; losses?: LossEntry[]; receipts?: GoodsProduced[]; wip?: CostElems;
  /** Cost expected per output unit when the order was created; lines keep the quantity and unit cost it was made of (null = unknown) */
  estimate?: { materialsPerUnit: number | null; laborPerUnit: number | null; overheadPerUnit: number | null; lines?: { productId: ID; qty: number; unitCost: number | null }[] };
  events?: { ts: string; userId: ID; from: string; to: string; note?: string }[];
  approvedBy?: ID; returns?: MaterialReturn[]; closedBy?: 'close' | 'receipt';
  /** Cost left when the order was closed or cancelled, one entry each time; reversed when it is opened again */
  variances?: { id: ID; ts: string; userId: ID; why: 'closed' | 'cancelled'; cost: CostElems; consumed: ConsumedLine[]; journalId?: ID; reversal?: ProductionReversal }[];
}

// ---------- orders
export interface AppliedPromo { promoId: ID; name: string; discount: number; bonusPoints: number; entitlements: number; freeItems: { productId: ID; qty: number }[]; couponIds?: ID[]; pendingCoupon?: { value: number; days: number } }
export interface OrderLine {
  id: ID; productId: ID; name: string; sku: string; qty: number; unitPrice: number;
  modifiers: { group: string; option: string; priceDelta: number }[]; note?: string;
  discount: number; isFree?: boolean; promoId?: ID;
  cost: number; costMaterials: number; costConversion: number; bom?: { bomId: ID; version: number };
  station?: Station | null; kds?: 'new' | 'preparing' | 'ready' | 'done'; returnedQty: number; restockedQty: number; externalSku?: string;
}
export interface Order {
  id: ID; no: string; channel: ChannelCode; branchId: ID; warehouseId: ID; customerId?: ID; externalId?: string;
  orderType: OrderType; status: OrderStatus; statusLog: { ts: string; status: OrderStatus; by: ID; note?: string }[];
  createdAt: string; recognizedAt?: string; lines: OrderLine[];
  subtotal: number; discountTotal: number; total: number; platformVoucher: number; vatRate: number;
  collectedBy: 'merchant' | 'platform'; payLater?: boolean; taxCode?: string; taxBase?: number; vatAmount?: number; taxRuleVersion?: number; settledAmount?: number; promotions: AppliedPromo[]; couponId?: ID;
  pointsEarned: number; bonusMult?: number; bonusFixed?: number; fees: { commission: number; paymentFee: number; shippingSubsidy: number; estimated: boolean };
  settlementId?: ID; creditNoted: number; refundsPaid: number; idempotencyKey?: string; note?: string; createdBy: ID;
  shipping?: { carrier?: string; tracking?: string; recipient?: string; address?: string }; cancelledReason?: string;
  tableNo?: string;
  // billed by a central invoice (Supabase, migration 20261122130000): the receivable left this device's books; outstanding/pending are the server's last answer
  central?: { invoiceId: string; invoiceNo: string; customerId: string; amount: number; outstanding: number; pending: number; at: string; syncedAt?: string; cancelled?: boolean };
}
export interface ReturnDoc {
  id: ID; no: string; orderId: ID; ts: string; lines: { lineId: ID; qty: number; restock: boolean }[];
  amount: number; netAmount: number; vatAmount: number; costReversed: number; reason: string;
  refund: { method: 'none' | 'cash' | 'transfer' | 'credit' | 'platform'; amount: number }; createdBy: ID;
}

// ---------- payments / receivables
export interface Receipt {
  id: ID; no: string; ts: string; customerId?: ID; amount: number; method: PayMethod; reference?: string;
  slipId?: ID; status: 'posted' | 'void'; voidReason?: string; journalId?: ID; note?: string; createdBy: ID;
  /** a transfer / QR into a bank account (the POS asks which): its movement in the central bank book (src/finance/bankSync.ts) */
  bank?: BankSync;
}
export interface Allocation { id: ID; receiptId: ID; orderId: ID; amount: number; ts: string; active: boolean; kind: 'payment' | 'reversal' | 'credit' }
export interface SlipRequest {
  id: ID; customerId: ID; orderIds: ID[]; amount: number; reference?: string; mediaId?: ID; createdAt: string;
  status: 'pending' | 'approved' | 'rejected'; reviewerId?: ID; reviewedAt?: string; rejectReason?: string;
  receiptId?: ID; checksum?: string; note?: string; transferAt?: string;
}

// ---------- channels
export interface ChannelAccount {
  channel: ChannelCode; name: string; enabled: boolean; connection: 'api' | 'csv' | 'native';
  verified: boolean; lastSyncAt?: string; shopName: string;
  commissionPct: number; paymentFeePct: number; shippingSubsidy: number; settlementDays: number;
}
export interface ChannelMapping { id: ID; channel: ChannelCode; externalSku: string; productId: ID | null; externalName: string }
export interface ExternalOrder {
  id: ID; channel: ChannelCode; externalId: string; receivedAt: string; status: 'imported' | 'error' | 'duplicate';
  error?: string; orderId?: ID; raw: Record<string, unknown>; source: 'sync' | 'csv' | 'webhook';
}
export interface SyncJob { id: ID; channel: ChannelCode; ts: string; source: 'sync' | 'csv'; fetched: number; imported: number; duplicates: number; errors: number; durationMs: number }
export interface Settlement {
  id: ID; no: string; channel: ChannelCode; createdAt: string; periodFrom: string; periodTo: string; orderIds: ID[];
  gross: number; commission: number; paymentFee: number; shippingSubsidy: number; net: number;
  status: 'pending' | 'received'; receivedAt?: string; receivedAmount?: number; variance?: number; journalId?: ID;
}

// ---------- promotions / loyalty / events
export type PromoActionType = 'percent' | 'fixed' | 'free_item' | 'bundle_price' | 'bonus_points' | 'event_entitlement' | 'coupon';
export interface PromoAction {
  type: PromoActionType; value?: number; bonusMode?: 'multiplier' | 'fixed'; productId?: ID; qty?: number; bundleProductIds?: ID[];
  eventId?: ID; perAmount?: number; maxPerOrder?: number; couponValue?: number; couponDays?: number;
}
export interface Promotion {
  id: ID; name: string; description: string; code?: string; status: 'draft' | 'active' | 'paused' | 'expired';
  priority: number; stacking: 'exclusive' | 'stackable'; startAt: string; endAt: string;
  channels: ChannelCode[]; branchIds: ID[]; customerGroups: string[]; weekdays?: number[]; timeFrom?: string; timeTo?: string;
  minOrder?: number; minQty?: number; productIds?: ID[]; categories?: string[]; minLifetimeSpend?: number; requireCustomer?: boolean;
  action: PromoAction; limits: { total?: number; perCustomer?: number; perOrder: number }; budget?: number;
}
export interface PromoRedemption { id: ID; promoId: ID; orderId: ID; customerId?: ID; ts: string; discount: number; bonusPoints: number; entitlements: number }
export interface Coupon {
  id: ID; code: string; customerId: ID; kind: 'percent' | 'fixed'; value: number; minOrder?: number; title: string;
  status: 'issued' | 'used' | 'expired' | 'cancelled'; source: 'reward' | 'promo'; sourceId: ID; expiresAt: string; usedOrderId?: ID; createdAt: string;
}
export interface PointEntry {
  id: ID; customerId: ID; ts: string; points: number; type: 'earn' | 'redeem' | 'adjust' | 'expire' | 'reverse' | 'restore' | 'bonus';
  refType?: string; refId?: ID; note?: string; expiresAt?: string; remaining?: number; by?: ID;
}
export interface Reward {
  id: ID; name: string; description: string; cost: number; stock: number | null; active: boolean; emoji: string;
  kind: 'item' | 'coupon'; productId?: ID; couponKind?: 'percent' | 'fixed'; couponValue?: number; couponMinOrder?: number;
}
export interface RewardRedemption { id: ID; customerId: ID; rewardId: ID; points: number; ts: string; status: 'issued' | 'fulfilled' | 'cancelled'; couponId?: ID; code: string; idempotencyKey?: string }

export interface EventDoc {
  id: ID; name: string; description: string; status: 'draft' | 'active' | 'paused' | 'closed';
  boards: { id: ID; name: string; color: string }[]; min: number; max: number; reservationMinutes: number;
  terms: string; createdAt: string; winners: { id: ID; boardId: ID; number: number; prize: string; selectionId?: ID; customerId?: ID; ts: string }[];
}
export interface Entitlement { id: ID; eventId: ID; customerId: ID; orderId?: ID; promoId?: ID; ts: string; status: 'available' | 'used' | 'void'; selectionId?: ID }
export interface EventSelection {
  id: ID; eventId: ID; boardId: ID; number: number; customerId: ID; entitlementId: ID; status: 'reserved' | 'confirmed' | 'released' | 'reset';
  reservedUntil?: string; ts: string; confirmedAt?: string; releasedAt?: string; releaseReason?: string; resetId?: ID; onBehalfBy?: ID;
}
export interface EventAdminAction { id: ID; eventId: ID; ts: string; by: ID; action: 'release' | 'reset_board' | 'reset_event' | 'pause' | 'resume' | 'close' | 'winner' | 'activate'; detail: string; affected: number }

// ---------- accounting
export type FsLine = 'cash' | 'receivables' | 'inventory' | 'tax_asset' | 'other_assets' | 'fixed_assets' | 'payables' | 'tax_payable' | 'customer_liabilities' | 'loans' | 'equity'
  | 'revenue' | 'contra_revenue' | 'cogs' | 'channel_costs' | 'opex' | 'other_income' | 'other_expense';
export type ControlKind = 'ar' | 'platform' | 'ap' | 'inventory' | 'cash_bank' | 'customer_credit' | 'tax' | 'supplier_deposit' | 'wip' | 'ar_central';
export interface Account {
  code: string; name: string; nameTh: string; type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'; normal: 'debit' | 'credit'; group: string; contra?: boolean;
  parent?: string; posting: boolean; system?: boolean; control?: ControlKind; fsLine: FsLine; cashFlow?: 'cash' | 'operating' | 'investing' | 'financing';
  taxCode?: string; active: boolean; effectiveFrom: string; inactiveFrom?: string; dims?: ('branch' | 'channel')[];
}
export interface TaxCode { id: ID; code: string; name: string; kind: 'vat' | 'zero' | 'exempt' | 'out_of_scope' | 'non_creditable'; rate: number; creditable: boolean; effectiveFrom: string; effectiveTo?: string; version: number; note?: string }
export interface MappingEntry { code: string; from: string }
export interface MappingChange { id: ID; role: string; toCode: string; effectiveFrom: string; reason: string; proposedBy: ID; proposedAt: string; status: 'pending' | 'approved' | 'rejected'; decidedBy?: ID; decidedAt?: string; decisionNote?: string }
export interface JournalDraft { id: ID; no: string; date: string; memo: string; lines: { account: string; debit: number; credit: number; memo?: string }[]; createdBy: ID; createdAt: string; status: 'draft' | 'submitted' | 'approved' | 'rejected'; submittedAt?: string; decidedBy?: ID; decidedAt?: string; reason?: string; journalId?: ID }
export interface OpeningSet { id: ID; no: string; asOf: string; source: string; preparedBy: ID; createdAt: string; status: 'draft' | 'reviewed' | 'approved' | 'posted'; reviewedBy?: ID; approvedBy?: ID; lines: { account: string; debit: number; credit: number; memo?: string }[]; journalId?: ID; note?: string }
export interface SetupState { version: number; status: 'draft' | 'approved'; approvedBy?: ID; approvedAt?: string; accountantReviewed: boolean; note: string; stageOwners: Record<string, ID>; history: { ts: string; by: ID; action: string; detail: string }[] }
export interface JournalLine { account: string; debit: number; credit: number; memo?: string }
export interface JournalDim { branchId?: ID; channel?: ChannelCode; supplierId?: ID }
export interface Journal {
  id: ID; no: string; date: string; memo: string; refType: string; refId?: ID; lines: JournalLine[];
  status: 'posted' | 'reversed'; reverses?: ID; reversedBy?: ID; createdBy: ID; manual?: boolean; dim?: JournalDim; approvedBy?: ID;
  /** Source details kept with the journal so reports can group it without a second copy of the numbers (daily expense claims). */
  info?: { claimNo: string; categoryCode: string; categoryNameEn: string; categoryNameTh: string; vendor?: string; paymentMethod: string; taxType: string; treatment: string; vat: number; wht: number; expenseDate: string; approvedAt?: string; postedBy?: ID; claimId?: string };
}
export interface Expense { id: ID; no: string; date: string; account: string; vendor: string; amount: number; vat: number; paidFrom: 'cash' | 'bank'; branchId?: ID; note?: string; journalId?: ID; mediaId?: ID }

// ---------- printing
export type DocType = 'receipt' | 'kitchen_ticket' | 'beverage_ticket' | 'packing_slip' | 'picking_list' | 'purchase_order' | 'goods_receipt' | 'payment_receipt' | 'statement' | 'event_report';
export interface Printer {
  id: ID; name: string; model: string; branchId: ID; paper: '58mm' | '80mm' | 'A4'; connection: 'browser' | 'agent' | 'pdf';
  status: 'online' | 'offline'; agentName?: string; lastSeen?: string;
}
export interface PrintRule { id: ID; docType: DocType; station?: Station; branchId?: ID; orderType?: OrderType; printerId: ID; priority: number }
export interface PrintJob {
  id: ID; docType: DocType; refType: string; refId: ID; printerId: ID | null; status: 'queued' | 'printing' | 'printed' | 'failed' | 'cancelled';
  attempts: number; idempotencyKey: string; reprintOf?: ID; reprintReason?: string; createdAt: string; printedAt?: string;
  error?: string; copies: number; station?: Station; createdBy: ID; branchId?: ID;
}

// ---------- media
export interface MediaFile {
  id: ID; kind: 'product_image' | 'customer_upload' | 'payment_slip' | 'supplier_doc' | 'purchase_invoice' | 'accounting_doc' | 'production_image' | 'event_image';
  name: string; mime: string; size: number; checksum: string; status: 'scanning' | 'available' | 'quarantined'; private: boolean;
  linkedType?: string; linkedId?: ID; uploadedBy: ID; createdAt: string; width?: number; height?: number;
  variants: { name: string; width: number; height: number; size: number }[]; dataUrl?: string; scanNote?: string; isMain?: boolean; sort?: number;
  /** staff pressed X before it was sent: never send this picture to the online shop by itself */
  shopHidden?: boolean;
}
export interface MediaAccess { id: ID; mediaId: ID; ts: string; userId: ID; action: 'view' | 'download' | 'signed_url'; }

// ---------- audit / settings
export interface AuditEntry { id: ID; ts: string; userId: ID; action: string; entity: string; entityId?: string; detail: string; severity: 'info' | 'warn' | 'critical' }
export interface LoyaltyConfig {
  earnBahtPerPoint: number; expiryMonths: number; categoryMultipliers: Record<string, number>;
  tiers: { name: string; minSpend: number; multiplier: number; color: string }[];
}

export interface DB {
  version: number;
  meta: { seq: Record<string, number>; lockedUntil: string | null; currentUserId: ID; seededAt: string; idem: Record<string, ID> };
  org: Org; branches: Branch[]; warehouses: Warehouse[]; roles: Role[]; users: User[];
  customers: Customer[]; products: Product[]; boms: Bom[];
  movements: Movement[]; balances: Record<string, Balance>; transfers: Transfer[]; counts: StockCount[];
  suppliers: Supplier[]; purchaseOrders: PurchaseOrder[]; grns: GoodsReceipt[]; apInvoices: SupplierInvoice[]; supplierPayments: SupplierPayment[]; supplierReturns: SupplierReturn[];
  productionOrders: ProductionOrder[];
  orders: Order[]; returns: ReturnDoc[]; receipts: Receipt[]; allocations: Allocation[]; slips: SlipRequest[];
  channelAccounts: ChannelAccount[]; mappings: ChannelMapping[]; externalOrders: ExternalOrder[]; syncJobs: SyncJob[]; settlements: Settlement[];
  promotions: Promotion[]; redemptions: PromoRedemption[]; coupons: Coupon[];
  pointsLedger: PointEntry[]; rewards: Reward[]; rewardRedemptions: RewardRedemption[]; loyalty: LoyaltyConfig;
  events: EventDoc[]; entitlements: Entitlement[]; selections: EventSelection[]; eventActions: EventAdminAction[]; eventIndex: Record<string, ID>;
  accounts: Account[]; journals: Journal[]; expenses: Expense[]; reconciled: Record<string, boolean>;
  taxCodes: TaxCode[]; postingMap: Record<string, MappingEntry[]>; mappingChanges: MappingChange[]; journalDrafts: JournalDraft[]; openingSets: OpeningSet[]; setup: SetupState;
  printers: Printer[]; printRules: PrintRule[]; printJobs: PrintJob[];
  media: MediaFile[]; mediaAccess: MediaAccess[]; audit: AuditEntry[];
}
