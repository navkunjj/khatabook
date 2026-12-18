import { useEffect, useRef, useState } from 'react';
import { ChatIcon } from './Icons';
import { fmtINR } from '../data/initialKhata';
import { formatIndiaDateTime } from '../utils/businessTime';
import { telegramHandle } from '../utils/customerContact';
import { formatLedgerText, useI18n } from '../utils/i18n.jsx';
import { ordersApi } from '../api';
import './hisaab-order.css';

function OrderBreakdown({ orderId, customerId }) {
  const [state, setState] = useState({ status: 'idle', order: null });
  async function load(event) {
    if (!event.currentTarget.open || state.status === 'loading' || state.status === 'ready') return;
    setState({ status: 'loading', order: null });
    try {
      const { order } = await ordersApi.get(orderId);
      if (!order || order.customerId !== customerId) throw new Error('Order unavailable');
      setState({ status: 'ready', order });
    } catch { setState({ status: 'error', order: null }); }
  }
  const order = state.order;
  const items = order?.quotation?.priceSnapshot?.length ? order.quotation.priceSnapshot : order?.items || [];
  return <details className="hisaab-order-details" onToggle={load}>
    <summary>Order {orderId} · View items</summary>
    {state.status === 'loading' && <p>Loading order details…</p>}
    {state.status === 'error' && <p>Could not load order details. Close and reopen to retry.</p>}
    {order && <div className="hisaab-order-breakdown">
      {items.length ? <ul>{items.map((item, index) => <li key={index}>
        <span>{item.name} · {item.quantity} {item.unit || ''}{Number.isFinite(item.unitPrice) ? ` × ${fmtINR(item.unitPrice)}` : ''}</span>
        <strong>{Number.isFinite(item.subtotal) ? fmtINR(item.subtotal) : 'Price not recorded'}</strong>
      </li>)}</ul> : <p>Items are not available for this order.</p>}
      <div className="hisaab-order-total"><span>Order total</span><strong>{fmtINR(order.settlement ? order.settlement.totalPaise / 100 : order.quotation?.totalAmount || 0)}</strong></div>
      <div className="hisaab-order-total"><span>Customer paid</span><strong>{order.settlement ? fmtINR(order.settlement.paidPaise / 100) : 'Not recorded'}</strong></div>
    </div>}
  </details>;
}

export function CustomerHisaab({ customer, onAddEntry, onOpenReminder, sampleWorkspace, privateShop = false }) {
  const { t } = useI18n();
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
      <aside className="card hisaab-panel" id="hisaab-panel" aria-label={t('customerHisaab')}>
        <div className="hisaab-eyebrow">{t('customerHisaab')}</div>
        <div className="empty-box">
          <p>{t('noCustomerSelected')}</p>
        </div>
      </aside>
    );
  }

  const username = privateShop ? telegramHandle(customer.telegramUsername) : '';
  const history = (customer.history || []).filter((tx) => !tx.receiptReclassification);
  const balLabel =
    customer.balance > 0 ? t('lenaHai') : customer.balance < 0 ? t('denaHai') : t('settled');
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
      setError(t('invalidAmountErr'));
      amountRef.current?.focus();
      return;
    }
    const saved = await onAddEntry(customer.id, inlineType, num, note.trim(), paymentMethod);
    if (saved) {
      setInlineType(null);
      setAmount('');
      setNote('');
      setError('');
    } else setError(t('saveEntryErr'));
  }

  return (
    <aside className="card hisaab-panel" id="hisaab-panel" aria-labelledby="hisaab-cust-name">
      <div className="hisaab-head">
        <div className="hisaab-identity">
          <div className="hisaab-eyebrow">{t('customerHisaab')}</div>
          <h2 className="hisaab-name" id="hisaab-cust-name">
            {customer.name}
          </h2>
          <div className="hisaab-phone num">
            {customer.phone || t('noPhoneProvided')}
            {customer.telegramChatId ? ` · ${t('telegramLinked')}` : ''}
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
          {t('udhaarDiyaBtn')}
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
          {t('paymentMilaBtn')}
        </button>
      </div>

      {inlineType && (
        <form className="inline-entry" onSubmit={handleSubmit} noValidate>
          <div className="inline-entry-head">
            <span className="inline-entry-title">
              {inlineType === 'udhaar'
                ? t('giveUdhaarTo', { name: customer.name })
                : t('receivePaymentFrom', { name: customer.name })}
            </span>
            <button
              className="link-btn"
              type="button"
              onClick={() => {
                setInlineType(null);
                setError('');
              }}
            >
              {t('cancel')}
            </button>
          </div>
          <div className="inline-entry-fields">
            <div className="field">
              <label className="sr-only" htmlFor="inline-amount">
                {t('amountPlaceholder')}
              </label>
              <input
                ref={amountRef}
                id="inline-amount"
                type="number"
                min="0.01"
                step="0.01"
                placeholder={t('amountPlaceholder')}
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
                {t('notePlaceholder')}
              </label>
              <input
                id="inline-note"
                type="text"
                placeholder={t('notePlaceholder')}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          {inlineType === 'jama' && <div className="field">
            <label className="field-label" htmlFor="inline-payment-method">{t('paymentMethodLabel')}</label>
            <select id="inline-payment-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              <option value="unknown">{t('notRecorded')}</option><option value="cash">{t('cash')}</option><option value="upi">{t('upi')}</option>
            </select>
          </div>}
          <div className="inline-entry-foot">
            <span className="form-error" role="alert">
              {error}
            </span>
            <button className="btn btn--primary btn--sm" type="submit">
              {t('saveEntry')}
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
        <span>{customer.telegramChatId ? t('previewTelegramReminder') : t('telegramNotLinked')}</span>
      </button>

      <div className="hisaab-history-head">
        <span>{t('transactionHistory')}</span>
        <span className="num">
          {history.length} {history.length === 1 ? t('entrySingle') : t('entryPlural')}
        </span>
      </div>

      <ul className="hisaab-history" role="list">
        {history.map((tx) => {
          const orderId = typeof tx.note === 'string' ? tx.note.match(/\bORD-[A-Z0-9-]+/i)?.[0] : null;
          return (
          <li className="hisaab-item" key={tx.id}>
            <div className="hisaab-item-meta">
              <div className="hisaab-item-type">
                {tx.type === 'udhaar' ? t('udhaar') : t('jama')} — {formatLedgerText(tx.note)}
              </div>
              <div className="hisaab-item-date num">{formatIndiaDateTime(tx.ts, tx.date)}</div>
              {orderId && <OrderBreakdown orderId={orderId} customerId={customer.id} />}
            </div>
            <span
              className={`hisaab-item-amt num ${
                tx.type === 'udhaar' ? 'tx-amt--udhaar' : 'tx-amt--jama'
              }`}
            >
              {fmtINR(tx.amount)}
            </span>
          </li>
        ); })}
      </ul>

      {Array.isArray(customer.orderHistory) && customer.orderHistory.length > 0 && (
        <>
          <div className="hisaab-history-head">
            <span>{t('telegramOrderHistory')}</span>
            <span className="num">
              {customer.orderCount || customer.orderHistory.length}{' '}
              {(customer.orderCount || customer.orderHistory.length) === 1 ? t('orderSingle') : t('orderPlural')}
            </span>
          </div>

          <ul className="hisaab-history" role="list">
            {customer.orderHistory.map((ord) => (
              <li className="hisaab-item" key={ord.orderId}>
                <div className="hisaab-item-meta">
                  <div className="hisaab-item-type num">
                    {ord.orderId} · {ord.itemCount} {ord.itemCount === 1 ? t('itemSingle') : t('itemPlural')}
                  </div>
                  <div className="hisaab-item-date num">
                    {t('statusLabel')}: {ord.status}
                    {ord.orderedAt
                      ? ` · ${formatIndiaDateTime(ord.orderedAt)}`
                      : ''}
                  </div>
                  <OrderBreakdown orderId={ord.orderId} customerId={customer.id} />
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
