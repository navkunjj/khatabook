import { useEffect, useState } from 'react';
import './dashboard.css';
import { ArrowDownIcon, ArrowUpIcon, InventoryIcon, OrdersIcon, TransferIcon } from './Icons';
import { fmtINR } from '../data/initialKhata';
import { dashboardTotals, OPEN_ORDER_STATUSES } from '../utils/dashboardTotals';
import { useI18n } from '../utils/i18n.jsx';

const priority = { pending: 0, accepted: 1, awaiting_confirmation: 2 };
const indDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long',
});
const money = (paise) => (paise < 0 ? '\u2212' : '') + fmtINR(paise / 100);

function Arrow() {
  return <svg className="dash-arrow" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>;
}

function Metric({ variant, icon, label, value, detail, action, onClick }) {
  return (
    <button className={`dash-metric dash-metric--${variant}`} type="button" onClick={onClick}>
      <span className="dash-metric-top"><span className="dash-metric-icon">{icon}</span></span>
      <span className="dash-metric-label">{label}</span>
      <strong className="dash-metric-value num">{value}</strong>
      {detail && <span className="dash-metric-detail">{detail}</span>}
      <span className="sr-only">{action}</span>
    </button>
  );
}

export function DashboardSummary({
  customers, transactions, orders, counts, onNavigate, inventorySummary,
  ledgerReady, ordersReady, inventoryReady, actions,
}) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  const stagesLabels = {
    awaiting_confirmation: t('stageAwaitingCustomer'),
    pending: t('stageNeedsApproval'),
    accepted: t('stageReadyToComplete'),
  };
  const accounts = (count) => `${count} ${count === 1 ? t('accountSingle') : t('accountPlural')}`;

  const stats = dashboardTotals(customers, transactions, now);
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
        <div><span className="dash-eyebrow">YOUR BUSINESS AT A GLANCE</span><h1>{t('shopOverview')}</h1><p className="dash-intro">Your daily shop activity, all in one place.</p></div>
        <span className="dash-date">{indDate.format(now)} <span aria-hidden="true">&middot;</span> IST</span>
      </header>

      {actions}

      <div className="dash-summary-label">Today's summary <span>Live shop data</span></div>
      <section className="dash-metrics" aria-label={t('collectionsAria')}>
        <section className="dash-cash" aria-label={t('paymentsTodayAria')}>
          <div className="dash-cash-top"><span className="dash-metric-icon"><TransferIcon /></span></div>
          <div className="dash-cash-label">{t('totalReceivedToday')}</div>
          <strong className="dash-cash-value num">{ledgerReady ? money(stats.totalReceivedPaise) : '\u2014'}</strong>
          <dl className="dash-cash-breakdown">
            <div><dt>{t('cash')}</dt><dd>{ledgerReady ? money(stats.cashPaise) : '\u2014'}</dd></div>
            <div><dt>{t('upi')}</dt><dd>{ledgerReady ? money(stats.upiPaise) : '\u2014'}</dd></div>
            {ledgerReady && stats.unknownPaise !== 0 && <div><dt>{t('unmarked')}</dt><dd>{money(stats.unknownPaise)}</dd></div>}
          </dl>
        </section>
        <Metric variant="orders" icon={<OrdersIcon />} label={t('openOrders')} value={ordersReady ? openCount : '\u2014'}
          action={t('openOrderQueueAction')}
          onClick={() => onNavigate('orders', 'open')} />
        <Metric variant="due" icon={<ArrowDownIcon />} label={t('lenaHai')}
          value={ledgerReady ? money(stats.receivablePaise) : '\u2014'}
          detail={ledgerReady ? accounts(stats.receivableCount) : undefined}
          action={t('viewReceivablesAction')} onClick={() => onNavigate('customers', 'lena')} />
        <Metric variant="pay" icon={<ArrowUpIcon />} label={t('denaHai')}
          value={ledgerReady ? money(stats.payablePaise) : '\u2014'}
          detail={ledgerReady ? accounts(stats.payableCount) : undefined}
          action={t('viewPayablesAction')} onClick={() => onNavigate('customers', 'dena')} />
      </section>

      <div className="dash-operations">
        <section className="dash-panel dash-queue" aria-labelledby="dashboard-open-heading">
          <div className="dash-panel-heading">
            <h2 id="dashboard-open-heading">{t('orderQueue')}</h2>
            <button className="dash-text-action" type="button" onClick={() => onNavigate('orders', 'open')}>{t('allOpenOrders')} <Arrow /></button>
          </div>
          <div className="dash-stages" role="group" aria-label={t('ordersByStageAria')}>
            {stages.map(({ status, count }) => (
              <button className="dash-stage" key={status} type="button" onClick={() => onNavigate('orders', status)}>
                <strong className="num">{ordersReady ? count : '\u2014'}</strong><span>{stagesLabels[status]}</span>
              </button>
            ))}
          </div>
          {nextOrders.length ? (
            <ul className="dash-order-list" aria-label={t('nextOrdersAria')}>
              {nextOrders.map((order) => (
                <li key={order.orderId}>
                  <span><b>{order.customerName}</b><small>{order.orderId}</small></span>
                  <span className={`order-status order-status--${order.status}`}>{stagesLabels[order.status]}</span>
                </li>
              ))}
            </ul>
          ) : ordersReady && openCount === 0 && <p className="dash-panel-note">{t('noOpenOrders')}</p>}
        </section>

        <section className="dash-panel dash-stock" aria-labelledby="dashboard-stock-heading">
          <div className="dash-panel-heading">
            <h2 id="dashboard-stock-heading">{t('stockWatch')}</h2>
            <span className="dash-stock-icon"><InventoryIcon /></span>
          </div>
          {inventoryReady ? <dl className="dash-stock-list">
            <div><dt>{t('outOfStock')}</dt><dd className={out > 0 ? 'dash-stock-urgent' : ''}>{out}</dd></div>
            <div><dt>{t('runningLow')}</dt><dd className={low > 0 ? 'dash-stock-low' : ''}>{low}</dd></div>
            <div><dt>{t('activeProducts')}</dt><dd>{active}</dd></div>
          </dl> : null}
          <button className="dash-text-action dash-stock-action" type="button" onClick={() => onNavigate('inventory')}>{t('manageInventory')} <Arrow /></button>
        </section>
      </div>
    </div>
  );
}
