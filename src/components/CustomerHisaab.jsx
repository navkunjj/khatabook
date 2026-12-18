import { useEffect, useRef, useState } from 'react';
import { ChatIcon } from './Icons';
import { fmtINR } from '../data/initialKhata';
import { formatIndiaDateTime } from '../utils/businessTime';
import { telegramHandle } from '../utils/customerContact';

import { WorkspaceNotice } from './Modals';

export function CustomerHisaab({ customer, onAddEntry, onOpenReminder, sampleWorkspace, privateShop = false }) {
  const [inlineType, setInlineType] = useState(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('unknown');
  const [error, setError] = useState('');
  const amountRef = useRef(null);

  useEffect(() => {
    setInlineType(null);
    setPaymentMethod('unknown');
    setAmount('');
    setNote('');
    setError('');
  }, [customer?.id]);

  useEffect(() => {
    if (inlineType && amountRef.current) {
      amountRef.current.focus();
    }
  }, [inlineType]);

  if (!customer) {
    return (
      <aside className="card hisaab-panel" id="hisaab-panel" aria-label="Customer hisaab">
        <div className="hisaab-eyebrow">Customer Hisaab</div>
        <div className="empty-box">
          <p>No customer selected. Add a customer to record udhaar or payments.</p>
        </div>
      </aside>
    );
  }

  const username = privateShop ? telegramHandle(customer.telegramUsername) : '';
  const history = (customer.history || []).filter((tx) => !tx.receiptReclassification);
  const balLabel =
    customer.balance > 0 ? 'Lena Hai' : customer.balance < 0 ? 'Dena Hai' : 'Settled';
  const balLabelClass =
    customer.balance > 0
      ? 'hisaab-bal-label--lena'
      : customer.balance < 0
      ? 'hisaab-bal-label--dena'
      : '';

  async function handleSubmit(e) {
    e.preventDefault();
    const num = Number(amount);
    if (!(num > 0)) {
      setError('Enter a valid ₹ amount.');
      amountRef.current?.focus();
      return;
    }
    const saved = await onAddEntry(customer.id, inlineType, num, note.trim(), paymentMethod);
    if (saved) {
      setInlineType(null);
      setAmount('');
      setNote('');
      setError('');
    } else setError('Could not save this entry. Please try again.');
  }

  return (
    <aside className="card hisaab-panel" id="hisaab-panel" aria-labelledby="hisaab-cust-name">
      <div className="hisaab-head">
        <div className="hisaab-identity">
          <div className="hisaab-eyebrow">Customer Hisaab</div>
          <h2 className="hisaab-name" id="hisaab-cust-name">
            {customer.name}
          </h2>
          <div className="hisaab-phone num">
            {customer.phone || 'No phone provided'}
            {customer.telegramChatId ? ' · Telegram linked' : ''}
            {username ? ` (${username})` : ''}
          </div>
        </div>
        <div className="hisaab-balance-box">
          <span className={`hisaab-bal-label ${balLabelClass}`}>{balLabel}</span>
          <span className="hisaab-bal-amount num">{fmtINR(customer.balance)}</span>
        </div>
      </div>

      <div className="hisaab-actions">
        <button
          className="btn btn--udhaar"
          type="button"
          onClick={() => {
            setError('');
            setInlineType('udhaar');
          }}
        >
          + Udhaar Diya
        </button>
        <button
          className="btn btn--jama"
          type="button"
          onClick={() => {
            setError('');
            setPaymentMethod('unknown');
            setInlineType('jama');
          }}
        >
          + Payment Mila
        </button>
      </div>

      {inlineType && (
        <form className="inline-entry" onSubmit={handleSubmit} noValidate>
          <div className="inline-entry-head">
            <span className="inline-entry-title">
              {inlineType === 'udhaar'
                ? `Give Udhaar to ${customer.name}`
                : `Receive Payment from ${customer.name}`}
            </span>
            <button
              className="link-btn"
              type="button"
              onClick={() => {
                setInlineType(null);
                setError('');
              }}
            >
              Cancel
            </button>
          </div>
          {sampleWorkspace && <WorkspaceNotice />}
          <div className="inline-entry-fields">
            <div className="field">
              <label className="sr-only" htmlFor="inline-amount">
                Amount in rupees
              </label>
              <input
                ref={amountRef}
                id="inline-amount"
                type="number"
                min="0.01"
                step="0.01"
                placeholder="Amount (₹)"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  if (error) setError('');
                }}
                required
              />
            </div>
            <div className="field">
              <label className="sr-only" htmlFor="inline-note">
                Note (optional)
              </label>
              <input
                id="inline-note"
                type="text"
                placeholder="Note (e.g. Atta, Dal, Milk)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          {inlineType === 'jama' && <div className="field">
            <label className="field-label" htmlFor="inline-payment-method">Payment method</label>
            <select id="inline-payment-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              <option value="unknown">Not recorded</option><option value="cash">Cash</option><option value="upi">UPI</option>
            </select>
          </div>}
          <div className="inline-entry-foot">
            <span className="form-error" role="alert">
              {error}
            </span>
            <button className="btn btn--primary btn--sm" type="submit">
              Save Entry
            </button>
          </div>
        </form>
      )}

      <button
        className="whatsapp-btn"
        type="button"
        disabled={customer.balance <= 0 || !customer.telegramChatId}
        onClick={() => onOpenReminder(customer)}
      >
        <ChatIcon size={16} />
        <span>{customer.telegramChatId ? 'Preview Telegram Reminder' : 'Telegram not linked'}</span>
      </button>

      <div className="hisaab-history-head">
        <span>Transaction History</span>
        <span className="num">
          {history.length} entr{history.length === 1 ? 'y' : 'ies'}
        </span>
      </div>

      <ul className="hisaab-history" role="list">
        {history.map((tx) => (
          <li className="hisaab-item" key={tx.id}>
            <div className="hisaab-item-meta">
              <div className="hisaab-item-type">
                {tx.type === 'udhaar' ? 'Udhaar' : 'Jama'} — {tx.note}
              </div>
              <div className="hisaab-item-date num">{formatIndiaDateTime(tx.ts, tx.date)}</div>
            </div>
            <span
              className={`hisaab-item-amt num ${
                tx.type === 'udhaar' ? 'tx-amt--udhaar' : 'tx-amt--jama'
              }`}
            >
              {fmtINR(tx.amount)}
            </span>
          </li>
        ))}
      </ul>

      {Array.isArray(customer.orderHistory) && customer.orderHistory.length > 0 && (
        <>
          <div className="hisaab-history-head">
            <span>Telegram Order History</span>
            <span className="num">
              {customer.orderCount || customer.orderHistory.length} order
              {(customer.orderCount || customer.orderHistory.length) === 1 ? '' : 's'}
            </span>
          </div>

          <ul className="hisaab-history" role="list">
            {customer.orderHistory.map((ord) => (
              <li className="hisaab-item" key={ord.orderId}>
                <div className="hisaab-item-meta">
                  <div className="hisaab-item-type num">
                    {ord.orderId} · {ord.itemCount} item{ord.itemCount === 1 ? '' : 's'}
                  </div>
                  <div className="hisaab-item-date num">
                    Status: {ord.status}
                    {ord.orderedAt
                      ? ` · ${formatIndiaDateTime(ord.orderedAt)}`
                      : ''}
                  </div>
                </div>
                <span className="hisaab-item-amt num">
                  {ord.totalAmount > 0 ? fmtINR(ord.totalAmount) : '—'}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}
