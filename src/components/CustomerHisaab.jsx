import { useEffect, useRef, useState } from 'react';
import { ChatIcon } from './Icons';
import { fmtINR } from '../data/initialKhata';

export function CustomerHisaab({ customer, onAddEntry, onOpenReminder }) {
  const [inlineType, setInlineType] = useState(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const amountRef = useRef(null);

  useEffect(() => {
    setInlineType(null);
    setAmount('');
    setNote('');
    setError('');
  }, [customer?.id]);

  useEffect(() => {
    if (inlineType && amountRef.current) {
      amountRef.current.focus();
    }
  }, [inlineType]);

  if (!customer) return null;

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
    const saved = await onAddEntry(customer.id, inlineType, num, note.trim());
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
          <div className="hisaab-phone num">{customer.phone}</div>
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
          <div className="inline-entry-fields">
            <div className="field">
              <label className="sr-only" htmlFor="inline-amount">
                Amount in rupees
              </label>
              <input
                ref={amountRef}
                id="inline-amount"
                type="number"
                min="1"
                step="1"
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
        disabled={customer.balance <= 0}
        onClick={() => onOpenReminder(customer)}
      >
        <ChatIcon size={16} />
        <span>Send WhatsApp Reminder</span>
      </button>

      <div className="hisaab-history-head">
        <span>Transaction History</span>
        <span className="num">
          {customer.history.length} entr{customer.history.length === 1 ? 'y' : 'ies'}
        </span>
      </div>

      <ul className="hisaab-history" role="list">
        {customer.history.map((tx) => (
          <li className="hisaab-item" key={tx.id}>
            <div className="hisaab-item-meta">
              <div className="hisaab-item-type">
                {tx.type === 'udhaar' ? 'Udhaar' : 'Jama'} — {tx.note}
              </div>
              <div className="hisaab-item-date num">{tx.date}</div>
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
    </aside>
  );
}
