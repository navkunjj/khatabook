import { useCallback, useEffect, useMemo, useState } from 'react';
import { fmtINR } from '../data/initialKhata';
import { formatIndiaDateTime } from '../utils/businessTime';
import { ordersApi } from '../api';
import paidStamp from '../assets/payment-stamps/paid.png';
import unpaidStamp from '../assets/payment-stamps/unpaid.png';
import partialStamp from '../assets/payment-stamps/partial.png';
import './payments.css';

const amount = (paise) => fmtINR((Number(paise) || 0) / 100);
const stamps = { Paid: paidStamp, Unpaid: unpaidStamp, Partial: partialStamp };

export default function PaymentsView() {
  const [data, setData] = useState({ orders: [], receipts: [] });
  const [status, setStatus] = useState('loading');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (quiet = false) => {
    try {
      const response = await fetch('/api/payments', { cache: 'no-store' });
      if (!response.ok) throw new Error('Payments unavailable');
      const result = await response.json();
      if (!Array.isArray(result.orders) || !Array.isArray(result.receipts)) throw new Error('Unexpected response');
      setData(result); setStatus('ready');
    } catch { if (!quiet) setStatus('error'); }
  }, []);
  useEffect(() => { refresh(); const timer = setInterval(() => { if (!document.hidden) refresh(true); }, 10000); return () => clearInterval(timer); }, [refresh]);

  const totals = useMemo(() => data.orders.reduce((sum, order) => {
    const s = order.settlement;
    if (s && Number.isSafeInteger(s.totalPaise) && Number.isSafeInteger(s.paidPaise)) {
      sum.total += s.totalPaise; sum.paid += s.paidPaise; sum.due += Math.max(0, s.totalPaise - s.paidPaise);
    }
    return sum;
  }, { total: 0, paid: 0, due: 0 }), [data.orders]);

  const filtered = data.orders.filter((o) => {
    const s = o.settlement;
    const state = !s ? 'unrecorded' : s.paidPaise >= s.totalPaise ? 'paid' : s.paidPaise > 0 ? 'partial' : 'unpaid';
    return (filter === 'all' || filter === state) && `${o.customerName} ${o.orderId}`.toLowerCase().includes(query.trim().toLowerCase());
  });

  function openEdit(order) {
    const next = order.settlement ? order : { ...order, settlement: { totalPaise: order.quoteTotalPaise, paidPaise: null, revision: 0, synced: true } };
    setEditing(next); setPaid(order.settlement ? String((order.settlement.paidPaise || 0) / 100) : '');
    setMethod(['cash', 'upi'].includes(order.settlement?.paymentMethod) ? order.settlement.paymentMethod : ''); setError('');
  }
  async function savePayment(event) {
    event.preventDefault();
    if (!editing?.settlement) return;
    const total = editing.settlement.totalPaise;
    if (!/^\d+(?:\.\d{1,2})?$/.test(paid) || Math.round(Number(paid) * 100) > total) { setError('Enter a valid total paid, up to the order total.'); return; }
    const value = Math.round(Number(paid) * 100);
    if (value > 0 && !['cash', 'upi'].includes(method)) { setError('Choose Cash or UPI.'); return; }
    const mode = value === 0 ? 'udhaar' : value === total ? 'paid' : 'partial';
    setBusy(true); setError('');
    try {
      await ordersApi.updatePayment(editing.orderId, { payment: { mode, amount: paid, method: value ? method : 'unknown' }, revision: editing.settlement.revision });
      setEditing(null); await refresh();
    } catch (e) { setError(e.message || 'Could not save payment.'); await refresh(true); }
    finally { setBusy(false); }
  }

  return <section className="payments-view" aria-labelledby="payments-title">
    <div className="payments-head"><div><h1 id="payments-title">Payments</h1><p>Order payments and customer receipts, together in one place.</p></div><button className="btn btn--secondary btn--sm" onClick={() => refresh()}>Refresh</button></div>
    {status === 'error' && <p role="alert" className="payments-message">Could not load payments. <button className="link-btn" onClick={() => refresh()}>Try again</button></p>}
    {status === 'loading' && <p className="payments-message">Loading payments…</p>}
    {status === 'ready' && <>
      <div className="payments-summary">
        <div><span>Completed order value</span><strong>{amount(totals.total)}</strong><small>Orders with payment records</small></div>
        <div><span>Received on orders</span><strong>{amount(totals.paid)}</strong><small>Recorded against orders</small></div>
        <div><span>Remaining on orders</span><strong>{amount(totals.due)}</strong><small>Outstanding order balances</small></div>
      </div>
      <p className="payments-note">Customer payments without an order link update the customer ledger but are not automatically allocated to an order.</p>
      <div className="payments-section-head"><div><h2>Order payments</h2><p>View the amount paid and remaining for each completed order.</p></div><div className="payments-controls"><input type="search" aria-label="Search order payments" placeholder="Search customer or order" value={query} onChange={(e) => setQuery(e.target.value)} /><select aria-label="Filter order payments" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All payments</option><option value="paid">Paid</option><option value="partial">Partially paid</option><option value="unpaid">Unpaid</option><option value="unrecorded">Not recorded</option></select></div></div>
      <div className="payments-table-wrap"><table className="payments-table"><thead><tr><th>Customer / Order</th><th>Order total</th><th>Paid</th><th>Remaining</th><th>Status</th><th></th></tr></thead><tbody>
        {filtered.map((order) => { const s = order.settlement; const due = s ? Math.max(0, s.totalPaise - s.paidPaise) : null; const label = !s ? 'Not recorded' : due === 0 ? 'Paid' : s.paidPaise ? 'Partial' : 'Unpaid'; return <tr key={order.orderId}>
          <td><strong>{order.customerName}</strong><small>{order.orderId} · {formatIndiaDateTime(order.completedAt)}</small><details><summary>View items</summary><ul>{order.items.map((item, index) => <li key={index}>{item.name} · {item.quantity} {item.unit} {Number.isFinite(item.subtotal) ? `— ${fmtINR(item.subtotal)}` : ''}</li>)}</ul></details></td>
          <td>{s ? amount(s.totalPaise) : order.quoteTotalPaise > 0 ? amount(order.quoteTotalPaise) : '—'}</td><td>{s ? amount(s.paidPaise) : '—'}</td><td className={due > 0 ? 'payments-due' : ''}>{s ? amount(due) : '—'}</td><td>{stamps[label] ? <img className={`payments-stamp payments-stamp--${label.toLowerCase()}`} src={stamps[label]} alt={label} /> : <span className="payments-status payments-status--unknown">{label}</span>}{s?.synced === false && <small>Ledger sync pending</small>}</td><td>{(s || (order.customerId && order.quoteTotalPaise > 0)) && <button className="link-btn" type="button" onClick={() => openEdit(order)}>Manage</button>}</td>
        </tr>; })}
      </tbody></table>{!filtered.length && <p className="payments-empty">No order payments found.</p>}</div>
      <div className="payments-section-head"><div><h2>Payment activity</h2><p>Order receipts, corrections and customer payments.</p></div></div>
      <div className="payments-activity">{data.receipts.length ? data.receipts.map((receipt) => <div className="payments-activity-row" key={`${receipt.customerId}:${receipt.id}`}><div><strong>{receipt.customerName}</strong><small>{receipt.orderId || 'Customer payment'} · {formatIndiaDateTime(receipt.date)} · {String(receipt.paymentMethod || 'unknown').toUpperCase()}</small></div><strong className={receipt.amountPaise < 0 ? 'payments-due' : 'payments-received'}>{receipt.amountPaise < 0 ? '−' : '+'}{amount(Math.abs(receipt.amountPaise))}</strong></div>) : <p className="payments-empty">No payments recorded yet.</p>}</div>
    </>}
    {editing && <div className="payments-overlay" role="presentation"><form className="payments-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-payment-title" onSubmit={savePayment}><h2 id="edit-payment-title">Manage payment</h2><p>{editing.customerName} · {editing.orderId}</p><p>Order total: <strong>{amount(editing.settlement.totalPaise)}</strong></p>{editing.settlement.synced === false ? <p role="alert">Ledger sync is pending. Open the order to retry sync before changing payment.</p> : <><label htmlFor="payment-paid">Total amount received so far (₹)</label><input id="payment-paid" type="number" min="0" step="0.01" value={paid} onChange={(e) => setPaid(e.target.value)} /><label htmlFor="payment-method">Payment method</label><select id="payment-method" value={method} onChange={(e) => setMethod(e.target.value)}><option value="">Choose method</option><option value="cash">Cash</option><option value="upi">UPI</option></select><p>Remaining: <strong>{amount(Math.max(0, editing.settlement.totalPaise - Math.round((Number(paid) || 0) * 100)))}</strong></p></>}{error && <p className="form-error" role="alert">{error}</p>}<div className="payments-dialog-actions"><button type="button" className="btn btn--secondary" onClick={() => setEditing(null)}>Cancel</button>{editing.settlement.synced !== false && <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>}</div></form></div>}
  </section>;
}
