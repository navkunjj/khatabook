import './dashboard.css';
import { ArrowDownIcon, ArrowUpIcon, OrdersIcon, TransferIcon } from './Icons';
import { fmtINR } from '../data/initialKhata';
import { dashboardTotals, OPEN_ORDER_STATUSES } from '../utils/dashboardTotals';

const STAGES = {
  awaiting_confirmation: 'Awaiting customer',
  pending: 'Needs approval',
  accepted: 'Ready to complete',
};

function Metric({ variant, icon, label, value, detail, onClick }) {
  return (
    <button className={`dash-metric dash-metric--${variant}`} type="button" onClick={onClick}>
      <span className="dash-metric-top">
        <span className="dash-metric-icon" aria-hidden="true">{icon}</span>
        <span className="dash-metric-link" aria-hidden="true">↗</span>
      </span>
      <span className="dash-metric-label">{label}</span>
      <strong className="dash-metric-value num">{value}</strong>
      <span className="dash-metric-detail">{detail}</span>
    </button>
  );
}

export function DashboardSummary({ customers, transactions, orders, counts, onNavigate }) {
  const stats = dashboardTotals(customers, transactions);
  const openOrders = orders.filter((order) => OPEN_ORDER_STATUSES.includes(order.status));
  const stages = OPEN_ORDER_STATUSES.map((status) => {
    const loaded = openOrders.filter((order) => order.status === status).length;
    return { status, count: Math.max(counts?.[status] || 0, loaded) };
  });
  const openCount = stages.reduce((sum, x) => sum + x.count, 0);
  const today = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date());
  const money = (paise) => (paise < 0 ? '−' : '') + fmtINR(paise / 100);
  const people = (count) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

  return (
    <div className="dash-summary">
      <header className="dash-heading" aria-labelledby="dashboard-heading">
        <div>
          <p className="dash-eyebrow">TODAY AT YOUR SHOP</p>
          <h1 id="dashboard-heading">Aaj ka Hisaab</h1>
        </div>
        <span className="dash-date">{today} · IST</span>
      </header>

      <div className="dash-metrics" aria-label="Cash, orders and outstanding balances">
        <section className="dash-cash" aria-label="Today's cash collection">
          <div className="dash-cash-top">
            <span className="dash-metric-icon" aria-hidden="true"><TransferIcon /></span>
            <span className="dash-cash-tag">TODAY</span>
          </div>
          <div className="dash-cash-label">Aaj galle mein aaya</div>
          <strong className="dash-cash-value num">{money(stats.cashPaise)}</strong>
          <small>Cash received, after corrections</small>
          <div className="dash-cash-breakdown">
            <span>UPI <b>{money(stats.upiPaise)}</b></span>
            {stats.hasUnknownMethod && <span>Unmarked <b>{money(stats.unknownPaise)}</b></span>}
            <span>All received <b>{money(stats.totalReceivedPaise)}</b></span>
          </div>
        </section>
        <Metric variant="orders" icon={<OrdersIcon />} label="Pending Orders" value={openCount}
          detail={openCount ? stages.filter(({ count }) => count > 0).map(({ status, count }) => `${count} ${STAGES[status].toLowerCase()}`).join(' · ') : 'No incomplete orders'}
          onClick={() => onNavigate('orders', 'open')} />
        <Metric variant="due" icon={<ArrowDownIcon />} label="Total Lena Hai"
          value={money(stats.receivablePaise)} detail={`Udhaar outstanding · ${people(stats.receivableCount)}`}
          onClick={() => onNavigate('customers', 'lena')} />
        <Metric variant="pay" icon={<ArrowUpIcon />} label="Total Dena Hai"
          value={money(stats.payablePaise)} detail={`Shop owes · ${people(stats.payableCount)}`}
          onClick={() => onNavigate('customers', 'dena')} />
      </div>

      {openCount > 0 && (
        <section className="card dash-open" aria-labelledby="dashboard-open-heading">
          <div className="card-head">
            <div><h2 className="card-title" id="dashboard-open-heading">Orders to finish</h2>
              <p className="card-sub">Not yet completed. These aren’t counted as collections.</p></div>
            <button className="link-btn" type="button" onClick={() => onNavigate('orders', 'open')}>See all open orders</button>
          </div>
          {openOrders.slice(0, 3).map((order) => (
            <div className="dash-open-row" key={order.orderId}>
              <span><b>{order.customerName}</b><small>{order.orderId}</small></span>
              <span className={`order-status order-status--${order.status}`}>{STAGES[order.status]}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
