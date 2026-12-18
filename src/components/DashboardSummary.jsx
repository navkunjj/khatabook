import './dashboard.css';
import { ArrowDownIcon, ArrowUpIcon, InventoryIcon, OrdersIcon, TransferIcon } from './Icons';
import { fmtINR } from '../data/initialKhata';
import { dashboardTotals, OPEN_ORDER_STATUSES } from '../utils/dashboardTotals';

const STAGES = {
  awaiting_confirmation: 'Awaiting customer',
  pending: 'Needs approval',
  accepted: 'Ready to complete',
};
const priority = { pending: 0, accepted: 1, awaiting_confirmation: 2 };
const indDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long',
});
const money = (paise) => (paise < 0 ? '\u2212' : '') + fmtINR(paise / 100);
const accounts = (count) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

function Arrow() {
  return <svg className="dash-arrow" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>;
}

function Metric({ variant, icon, label, value, detail, action, onClick }) {
  return (
    <button className={`dash-metric dash-metric--${variant}`} type="button" onClick={onClick}>
      <span className="dash-metric-top"><span className="dash-metric-icon">{icon}</span><Arrow /></span>
      <span className="dash-metric-label">{label}</span>
      <strong className="dash-metric-value num">{value}</strong>
      <span className="dash-metric-detail">{detail}</span>
      <span className="dash-metric-action">{action}</span>
    </button>
  );
}

export function DashboardSummary({
  customers, transactions, orders, counts, onNavigate, inventorySummary,
  ledgerReady, ordersReady, inventoryReady, actions,
}) {
  const stats = dashboardTotals(customers, transactions);
  const openOrders = orders.filter((order) => OPEN_ORDER_STATUSES.includes(order.status));
  const stages = OPEN_ORDER_STATUSES.map((status) => {
    const loaded = openOrders.filter((order) => order.status === status).length;
    return { status, count: Math.max(counts?.[status] || 0, loaded) };
  });
  const openCount = stages.reduce((sum, x) => sum + x.count, 0);
  const nextOrders = openOrders.slice().sort((a, b) => priority[a.status] - priority[b.status]).slice(0, 3);
  const low = inventorySummary?.lowStockCount || 0;
  const out = inventorySummary?.outOfStockCount || 0;
  const active = inventorySummary?.totalActiveProducts || 0;

  return (
    <div className="dash-summary">
      <header className="dash-heading">
        <div>
          <p className="dash-eyebrow">SHOP WORKSPACE</p>
          <h1>Shop overview</h1>
          <p className="dash-heading-caption">Aaj ka hisaab, orders and stock in one place.</p>
        </div>
        <span className="dash-date">{indDate.format(new Date())} <span aria-hidden="true">&middot;</span> IST</span>
      </header>

      {actions}

      <section className="dash-metrics" aria-label="Today's collections and outstanding balances">
        <section className="dash-cash" aria-label="Today's cash collection">
          <div className="dash-cash-top"><span className="dash-metric-icon"><TransferIcon /></span><span className="dash-cash-tag">TODAY &middot; IST</span></div>
          <div className="dash-cash-label">Cash collected</div>
          <strong className="dash-cash-value num">{ledgerReady ? money(stats.cashPaise) : '\u2014'}</strong>
          <small>{ledgerReady ? 'Recorded cash receipts, after corrections' : 'Waiting for ledger data'}</small>
          <dl className="dash-cash-breakdown">
            <div><dt>UPI</dt><dd>{ledgerReady ? money(stats.upiPaise) : '\u2014'}</dd></div>
            {ledgerReady && stats.hasUnknownMethod && <div><dt>Unmarked</dt><dd>{money(stats.unknownPaise)}</dd></div>}
            <div><dt>Total received</dt><dd>{ledgerReady ? money(stats.totalReceivedPaise) : '\u2014'}</dd></div>
          </dl>
        </section>
        <Metric variant="orders" icon={<OrdersIcon />} label="Open orders" value={ordersReady ? openCount : '\u2014'}
          detail="Awaiting confirmation, approval or fulfillment" action="Open order queue"
          onClick={() => onNavigate('orders', 'open')} />
        <Metric variant="due" icon={<ArrowDownIcon />} label="Lena hai"
          value={ledgerReady ? money(stats.receivablePaise) : '\u2014'}
          detail={ledgerReady ? `Outstanding from ${accounts(stats.receivableCount)}` : 'Waiting for ledger data'}
          action="View receivables" onClick={() => onNavigate('customers', 'lena')} />
        <Metric variant="pay" icon={<ArrowUpIcon />} label="Dena hai"
          value={ledgerReady ? money(stats.payablePaise) : '\u2014'}
          detail={ledgerReady ? `Owed to ${accounts(stats.payableCount)}` : 'Waiting for ledger data'}
          action="View payables" onClick={() => onNavigate('customers', 'dena')} />
      </section>

      <div className="dash-operations">
        <section className="dash-panel dash-queue" aria-labelledby="dashboard-open-heading">
          <div className="dash-panel-heading">
            <div><p className="dash-eyebrow">FULFILLMENT</p><h2 id="dashboard-open-heading">Order queue</h2></div>
            <button className="dash-text-action" type="button" onClick={() => onNavigate('orders', 'open')}>All open orders <Arrow /></button>
          </div>
          <div className="dash-stages" role="group" aria-label="Orders by stage">
            {stages.map(({ status, count }) => (
              <button className="dash-stage" key={status} type="button" onClick={() => onNavigate('orders', status)}>
                <strong className="num">{ordersReady ? count : '\u2014'}</strong><span>{STAGES[status]}</span>
              </button>
            ))}
          </div>
          {nextOrders.length ? (
            <ul className="dash-order-list" aria-label="Next orders">
              {nextOrders.map((order) => (
                <li key={order.orderId}>
                  <span><b>{order.customerName}</b><small>{order.orderId}</small></span>
                  <span className={`order-status order-status--${order.status}`}>{STAGES[order.status]}</span>
                </li>
              ))}
            </ul>
          ) : <p className="dash-panel-note">{!ordersReady ? 'Waiting for order data.' :
            openCount ? 'Open the order queue to see pending work.' : 'No orders waiting to be processed.'}</p>}
        </section>

        <section className="dash-panel dash-stock" aria-labelledby="dashboard-stock-heading">
          <div className="dash-panel-heading">
            <div><p className="dash-eyebrow">INVENTORY</p><h2 id="dashboard-stock-heading">Stock watch</h2></div>
            <span className="dash-stock-icon"><InventoryIcon /></span>
          </div>
          {inventoryReady ? <dl className="dash-stock-list">
            <div><dt>Out of stock</dt><dd className={out > 0 ? 'dash-stock-urgent' : ''}>{out}</dd></div>
            <div><dt>Running low</dt><dd className={low > 0 ? 'dash-stock-low' : ''}>{low}</dd></div>
            <div><dt>Active products</dt><dd>{active}</dd></div>
          </dl> : <p className="dash-panel-note">Waiting for inventory data.</p>}
          <button className="dash-text-action dash-stock-action" type="button" onClick={() => onNavigate('inventory')}>Manage inventory <Arrow /></button>
        </section>
      </div>
    </div>
  );
}
