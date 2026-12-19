import { fmtINR } from '../data/initialKhata';
import { formatIndiaDateTime } from '../utils/businessTime';
import './new-order-alert.css';

export default function NewOrderAlert({ order, remaining, onDismiss, onView }) {
  if (!order) return null;
  const items = Array.isArray(order.items) ? order.items : [];
  return <aside className="new-order-alert" role="status" aria-live="polite" aria-labelledby="new-order-alert-title">
    <div className="new-order-alert-head"><div><span className="new-order-alert-kicker">NEW ORDER {remaining > 1 ? `· ${remaining} new` : ''}</span><h2 id="new-order-alert-title">Order received</h2></div><button type="button" className="new-order-alert-close" aria-label="Dismiss order notification" onClick={onDismiss}>×</button></div>
    <p className="new-order-alert-customer">{order.customerName || 'Customer'}{order.telegram?.username ? ` · @${order.telegram.username.replace(/^@/, '')}` : ''}</p>
    <p className="new-order-alert-meta">{order.source === 'telegram' ? 'Telegram' : 'Shop order'} · {formatIndiaDateTime(order.quotation?.confirmedAt || order.requestedAt)}</p>
    <ul>{items.slice(0, 3).map((item, index) => <li key={index}>{item.name} <span>{item.quantity} {item.unit || ''}</span></li>)}</ul>
    {items.length > 3 && <p className="new-order-alert-meta">+{items.length - 3} more items</p>}
    {Number(order.quotation?.totalAmount) > 0 && <p className="new-order-alert-total">Order total <strong>{fmtINR(Number(order.quotation.totalAmount))}</strong></p>}
    <div className="new-order-alert-actions"><button type="button" className="btn btn--secondary btn--sm" onClick={onDismiss}>Dismiss</button><button type="button" className="btn btn--primary btn--sm" onClick={onView}>View orders</button></div>
  </aside>;
}
