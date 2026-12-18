import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { WorkspaceNotice } from './Modals';

const OPEN_ORDER_STATUSES = ['awaiting_confirmation', 'pending', 'accepted'];
const STATUS_TABS = [
  { id: 'open', label: 'Open Orders' },
  { id: 'awaiting_confirmation', label: 'Awaiting Confirmation' },
  { id: 'pending', label: 'Pending Orders' },
  { id: 'accepted', label: 'Accepted Orders' },
  { id: 'rejected', label: 'Rejected Orders' },
  { id: 'completed', label: 'Completed Orders' },
  { id: 'cancelled', label: 'Cancelled' },
];

const STATUS_LABELS = {
  open: 'Open',
  awaiting_confirmation: 'Awaiting Confirmation',
  pending: 'Pending',
  accepted: 'Accepted',
  rejected: 'Rejected',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

const CONFIRMATION_LABELS = {
  not_required: 'Direct Entry',
  pending: 'Pending Customer',
  confirmed: 'Customer Confirmed',
  cancelled: 'Cancelled by Customer',
  expired: 'Expired',
  reconfirmation_required: 'Reconfirmation Sent',
};

function fmtPrice(val) {
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(val) || 0)}`;
}

function formatOrderTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(date)
    .replace(',', '');
}

function formatTelegramIdentity(telegram) {
  if (!telegram) return '';
  const parts = [];
  if (telegram.username) parts.push(`@${telegram.username}`);
  if (telegram.userId) parts.push(`TG #${telegram.userId}`);
  return parts.join(' · ');
}

function formatItemQuantity(item) {
  const qty = item?.quantity ?? '';
  const unit = item?.unit ? ` ${item.unit}` : '';
  return `${qty}${unit}`.trim();
}

function useDialogSync(dialogRef, isOpen, onClose) {
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (isOpen && !dlg.open) {
      dlg.showModal();
    } else if (!isOpen && dlg.open) {
      dlg.close();
    }
  }, [dialogRef, isOpen]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handleClose = () => onClose();
    dlg.addEventListener('close', handleClose);
    return () => dlg.removeEventListener('close', handleClose);
  }, [dialogRef, onClose]);
}

function OrderDetailsModal({ order, busyId, onClose, onTransition }) {
  const dlgRef = useRef(null);
  const [actionNote, setActionNote] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [partialAmount, setPartialAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('unknown');
  const [paymentError, setPaymentError] = useState('');

  useDialogSync(dlgRef, Boolean(order), onClose);

  useEffect(() => {
    setActionNote('');
    setPaymentError('');
    const settled = order?.settlement;
    setPaymentMode(settled ? (settled.paidPaise === 0 ? 'udhaar' : settled.paidPaise === settled.totalPaise ? 'paid' : 'partial') : '');
    setPartialAmount(settled?.paidPaise > 0 ? String(settled.paidPaise / 100) : '');
    setPaymentMethod(settled?.paymentMethod || 'unknown');
  }, [order?.orderId, order?.settlement?.revision]);

  const tgIdentity = formatTelegramIdentity(order?.telegram);
  const isBusy = Boolean(order && busyId === order.orderId);
  const orderTotal = order?.settlement ? order.settlement.totalPaise / 100 : Number(order?.quotation?.totalAmount || 0);
  const canPost = Boolean(order?.customerId && orderTotal > 0);
  const syncPending = order?.settlement?.synced === false;
  const paidNow = paymentMode === 'paid' ? orderTotal : paymentMode === 'partial' ? Number(partialAmount) || 0 : 0;

  async function runAction(action) {
    if (!order) return;
    let details = {};
    if (action === 'payment' && syncPending) {
      details = { retry: true };
    } else if (['complete', 'payment'].includes(action) && canPost) {
      if (!paymentMode) return setPaymentError('Select how the order was paid.');
      if (paymentMode === 'partial' && (!/^\d+(?:\.\d{1,2})?$/.test(partialAmount) || Number(partialAmount) <= 0 || Number(partialAmount) >= orderTotal)) {
        return setPaymentError('Enter an amount between zero and the order total.');
      }
      details = { payment: { mode: paymentMode, amount: partialAmount, method: paymentMode === 'udhaar' ? 'unknown' : paymentMethod }, revision: order.settlement?.revision || 0 };
    }
    setPaymentError('');
    const ok = await onTransition(order.orderId, action, actionNote.trim(), details);
    if (ok) setActionNote('');
  }

  return (
    <dialog
      ref={dlgRef}
      className="modal modal--wide"
      aria-labelledby="order-detail-title"
      onClick={(e) => {
        if (e.target === dlgRef.current) onClose();
      }}
    >
      {order && (
        <div className="modal-card">
          <div className="modal-head">
            <div>
              <h2 id="order-detail-title" className="num">
                Order {order.orderId}
              </h2>
            </div>
            <div className="order-modal-head-right">
              <span className={`order-status order-status--${order.status}`}>
                {STATUS_LABELS[order.status] || order.status}
              </span>
              <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
                <CloseIcon />
              </button>
            </div>
          </div>

          <div className="modal-body">
            <div className="order-detail-grid">
              <div className="order-detail-cell">
                <span className="order-detail-label">Customer</span>
                <span className="order-detail-val">{order.customerName}</span>
              </div>
              <div className="order-detail-cell">
                <span className="order-detail-label">Phone</span>
                <span className="order-detail-val num">{order.customerPhone || 'Not provided'}</span>
              </div>
              <div className="order-detail-cell">
                <span className="order-detail-label">Telegram Identity</span>
                <span className="order-detail-val num">
                  {tgIdentity || 'Manual / Not linked'}
                </span>
              </div>
              <div className="order-detail-cell">
                <span className="order-detail-label">Requested At</span>
                <span className="order-detail-val num">{formatOrderTime(order.requestedAt)}</span>
              </div>
            </div>

            {order.telegram?.chatId && (
              <div className="order-tg-meta num">
                Telegram Chat ID: {order.telegram.chatId}
                {order.telegram.messageId ? ` · Message #${order.telegram.messageId}` : ''}
              </div>
            )}

            <div className="order-section">
              <div className="order-section-title">
                Ordered Products &amp; Price Snapshot
                {order.quotation?.totalAmount > 0
                  ? ` · Total Quotation: ${fmtPrice(order.quotation.totalAmount)}`
                  : ''}
              </div>
              <ul className="order-items-box" role="list">
                {(order.quotation?.priceSnapshot?.length
                  ? order.quotation.priceSnapshot
                  : order.items
                ).map((item, idx) => (
                  <li key={`${item.name}-${idx}`} className="order-item-row">
                    <div>
                      <span>{item.name}</span>
                      {typeof item.unitPrice === 'number' && (
                        <span className="order-cust-meta num">
                          {' '}
                          @ {fmtPrice(item.unitPrice)}/{item.unit || 'unit'}
                        </span>
                      )}
                    </div>
                    <span className="order-item-qty num">
                      {formatItemQuantity(item)}
                      {typeof item.subtotal === 'number' ? ` · ${fmtPrice(item.subtotal)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="order-tg-meta">
              Customer confirmation:{' '}
              <strong>
                {CONFIRMATION_LABELS[order.customerConfirmationStatus] ||
                  order.customerConfirmationStatus ||
                  'Confirmed'}
              </strong>
              {order.stockReservation?.reserved ? ' · Stock reserved' : ''}
              {order.stockReservation?.deducted ? ' · Stock deducted' : ''}
            </div>

            <div className="order-section">
              <div className="order-section-title">Customer Notes</div>
              <p className="order-notes-box">{order.notes || 'No customer notes.'}</p>
            </div>

            <div className="order-section">
              <div className="order-section-title">Status History</div>
              <ul className="order-history-list" role="list">
                {(order.statusHistory || []).map((entry, idx) => (
                  <li key={`${entry.status}-${idx}`} className="order-history-item">
                    <div className="order-history-top">
                      <span className={`order-status order-status--${entry.status}`}>
                        {STATUS_LABELS[entry.status] || entry.status}
                      </span>
                      <span className="order-history-time num">
                        {formatOrderTime(entry.changedAt)}
                      </span>
                    </div>
                    <div className="order-history-note">
                      {entry.note || 'Status updated'}
                      {entry.changedBy ? ` · by ${entry.changedBy}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {canPost && ['accepted', 'completed'].includes(order.status) && (
              <div className="order-section">
                <div className="order-section-title">Payment and customer khata</div>
                {syncPending ? <p role="alert">Payment was saved, but the khata update is pending. Retry below.</p> : (
                  <>
                    <div className="field-row">
                      <div className="field">
                        <label className="field-label" htmlFor="order-payment-mode">Payment status</label>
                        <select id="order-payment-mode" value={paymentMode} disabled={isBusy}
                          onChange={(e) => { setPaymentMode(e.target.value); setPaymentError(''); }}>
                          <option value="">Choose payment status</option>
                          <option value="paid">Paid in full</option>
                          <option value="partial">Partially paid</option>
                          <option value="udhaar">Udhaar (unpaid)</option>
                        </select>
                      </div>
                      {['paid', 'partial'].includes(paymentMode) && (
                        <div className="field">
                          <label className="field-label" htmlFor="order-payment-method">Payment received by</label>
                          <select id="order-payment-method" value={paymentMethod} disabled={isBusy}
                            onChange={(e) => setPaymentMethod(e.target.value)}>
                            <option value="unknown">Not recorded</option>
                            <option value="cash">Cash</option>
                            <option value="upi">UPI / digital</option>
                          </select>
                        </div>
                      )}
                      {paymentMode === 'partial' && (
                        <div className="field">
                          <label className="field-label" htmlFor="order-partial-paid">Amount already received</label>
                          <input id="order-partial-paid" type="number" min="0.01" step="0.01" value={partialAmount}
                            disabled={isBusy} onChange={(e) => { setPartialAmount(e.target.value); setPaymentError(''); }} />
                        </div>
                      )}
                    </div>
                    {paymentMode && <p>Order total: {fmtPrice(orderTotal)} · Remaining from this order: {fmtPrice(Math.max(0, orderTotal - paidNow))}</p>}
                  </>
                )}
                {paymentError && <p className="form-error" role="alert">{paymentError}</p>}
              </div>
            )}
            {(order.status === 'pending' || order.status === 'accepted' || (order.status === 'completed' && canPost && !syncPending)) && (
              <div className="field">
                <label className="field-label" htmlFor="order-action-note">
                  Status note (optional)
                </label>
                <input
                  id="order-action-note"
                  type="text"
                  maxLength={300}
                  placeholder={
                    order.status === 'pending'
                      ? 'e.g. Ready in 20 mins, or Out of stock'
                      : 'e.g. Picked up / Delivered'
                  }
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="modal-foot">
            {order.status === 'pending' && (
              <>
                <button
                  className="btn btn--secondary btn--sm"
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction('reject')}
                >
                  Reject Order
                </button>
                <button
                  className="btn btn--primary btn--sm"
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction('accept')}
                >
                  Accept Order
                </button>
              </>
            )}
            {order.status === 'accepted' && (
              <>
                <button
                  className="btn btn--secondary btn--sm order-reject-btn"
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction('cancel')}
                >
                  Cancel &amp; Restore Stock
                </button>
                <button
                  className="btn btn--primary btn--sm"
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction('complete')}
                >
                  Mark as Completed
                </button>
              </>
            )}
            {order.status === 'completed' && canPost && (
              <button className="btn btn--primary btn--sm" type="button" disabled={isBusy}
                onClick={() => runAction('payment')}>
                {syncPending ? 'Retry Khata Sync' : 'Save Payment Correction'}
              </button>
            )}
            <button className="btn btn--secondary btn--sm" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

function CreateOrderModal({ isOpen, onClose, onCreateOrder, sampleWorkspace }) {
  const dlgRef = useRef(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [items, setItems] = useState([{ name: '', quantity: '' }]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [requestKey, setRequestKey] = useState('');

  useDialogSync(dlgRef, isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setCustomerName('');
      setCustomerPhone('');
      setItems([{ name: '', quantity: '' }]);
      setNotes('');
      setSubmitting(false);
      setError('');
      setRequestKey(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      );
    }
  }, [isOpen]);

  function updateItem(idx, field, value) {
    setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));
  }

  function addItemRow() {
    if (items.length >= 20) return;
    setItems((prev) => [...prev, { name: '', quantity: '' }]);
  }

  function removeItemRow(idx) {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const cleanName = customerName.trim();
    const cleanItems = items
      .map((row) => ({ name: row.name.trim(), quantity: row.quantity.trim() }))
      .filter((row) => row.name || row.quantity);

    if (cleanName.length < 2) {
      setError('Enter the customer name (at least 2 characters).');
      return;
    }
    if (cleanItems.length === 0 || cleanItems.some((row) => !row.name || !row.quantity)) {
      setError('Enter both product name and quantity for each item.');
      return;
    }

    setSubmitting(true);
    setError('');
    const result = await onCreateOrder(
      {
        customerName: cleanName,
        customerPhone: customerPhone.trim(),
        items: cleanItems,
        notes: notes.trim(),
        source: 'web',
      },
      requestKey
    );
    setSubmitting(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.message || 'Could not create order request.');
    }
  }

  return (
    <dialog
      ref={dlgRef}
      className="modal modal--wide"
      aria-labelledby="create-order-title"
      onClick={(e) => {
        if (e.target === dlgRef.current) onClose();
      }}
    >
      <form className="modal-card" onSubmit={handleSubmit} noValidate>
        <div className="modal-head">
          <h2 id="create-order-title">New Order Request</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          {sampleWorkspace && <WorkspaceNotice phone />}
          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="order-cust-name">
                Customer name
              </label>
              <input
                id="order-cust-name"
                type="text"
                placeholder="e.g. Sunita Devi"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="order-cust-phone">
                Mobile number (optional)
              </label>
              <input
                id="order-cust-phone"
                type="tel"
                placeholder="+91 98110 22345"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
              />
            </div>
          </div>

          <div className="order-section">
            <div className="order-items-head">
              <span className="field-label">Ordered products &amp; quantity</span>
              <button
                className="link-btn"
                type="button"
                onClick={addItemRow}
                disabled={items.length >= 20}
              >
                + Add item
              </button>
            </div>
            <div className="order-item-inputs">
              {items.map((row, idx) => (
                <div key={idx} className="order-item-input-row">
                  <input
                    type="text"
                    placeholder="Product (e.g. Aashirvaad Atta 5kg)"
                    aria-label={`Product ${idx + 1}`}
                    value={row.name}
                    onChange={(e) => updateItem(idx, 'name', e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Qty (e.g. 2)"
                    aria-label={`Quantity ${idx + 1}`}
                    value={row.quantity}
                    onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                  />
                  {items.length > 1 && (
                    <button
                      className="icon-btn"
                      type="button"
                      onClick={() => removeItemRow(idx)}
                      aria-label={`Remove item ${idx + 1}`}
                    >
                      <CloseIcon size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="order-notes">
              Customer notes (optional)
            </label>
            <textarea
              id="order-notes"
              rows={2}
              placeholder="e.g. Pack separately, pickup at 6 PM"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <p className="form-error" role="alert">
            {error}
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" type="submit" disabled={submitting}>
            {submitting ? 'Saving…' : 'Create Order Request'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function OrdersView({
  orders,
  counts,
  filter,
  onFilterChange,
  searchQuery,
  loading,
  busyId,
  onRefresh,
  onCreateOrder,
  onTransitionOrder,
  onInspectOrder,
  sampleWorkspace,
}) {
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [selectedOrderSnapshot, setSelectedOrderSnapshot] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);

  const q = searchQuery.trim().toLowerCase();
  const filtered = orders.filter((order) => {
    if (filter === 'open' ? !OPEN_ORDER_STATUSES.includes(order.status) : order.status !== filter) return false;
    if (!q) return true;
    const productsText = (order.items || [])
      .map((item) => `${item.name} ${item.quantity} ${item.unit || ''}`)
      .join(' ');
    const tgText = `${order.telegram?.username || ''} ${order.telegram?.userId || ''} ${
      order.telegram?.chatId || ''
    }`;
    return `${order.orderId} ${order.customerName} ${order.customerPhone} ${tgText} ${productsText} ${order.notes}`
      .toLowerCase()
      .includes(q);
  });

  const activeOrder =
    orders.find((o) => o.orderId === selectedOrderId) ||
    (selectedOrderSnapshot && selectedOrderSnapshot.orderId === selectedOrderId
      ? selectedOrderSnapshot
      : null);

  async function handleOpenDetails(order) {
    setSelectedOrderSnapshot(order);
    setSelectedOrderId(order.orderId);
    if (onInspectOrder) {
      const fresh = await onInspectOrder(order.orderId);
      if (fresh) setSelectedOrderSnapshot(fresh);
    }
  }

  function handleCloseDetails() {
    setSelectedOrderId('');
    setSelectedOrderSnapshot(null);
  }

  return (
    <section className="view-pane" aria-label="Order requests">
      <div className="page-head">
        <div>
          <h1 className="page-title">Order Requests</h1>
          <p className="page-sub">
            Accept orders, record payment at completion, and update the customer khata automatically.
          </p>
        </div>
        <div className="orders-head-actions">
          <button className="btn btn--secondary btn--sm" type="button" onClick={onRefresh}>
            Refresh
          </button>
          <button className="btn btn--primary btn--sm" type="button" onClick={() => setCreateOpen(true)}>
            + New Order
          </button>
        </div>
      </div>

      <div className="orders-toolbar">
        <div className="seg-group orders-seg-group" role="group" aria-label="Filter order requests">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              className="seg-btn"
              type="button"
              aria-pressed={String(filter === tab.id)}
              onClick={() => onFilterChange(tab.id)}
            >
              {tab.label} ({counts?.[tab.id] ?? (tab.id === 'open'
                ? OPEN_ORDER_STATUSES.reduce((total, status) => total + (counts?.[status] || 0), 0)
                : 0)})
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        {loading ? (
          <div className="empty-box">
            <p>Loading order requests…</p>
          </div>
        ) : filtered.length > 0 ? (
          <div className="table-wrap">
            <table className="tx-table orders-table">
              <thead>
                <tr>
                  <th scope="col">Order ID</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Products &amp; Price Snapshot</th>
                  <th scope="col">Total</th>
                  <th scope="col">Notes</th>
                  <th scope="col">Requested</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="col-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((order) => {
                  const tgIdentity = formatTelegramIdentity(order.telegram);
                  const isBusy = busyId === order.orderId;
                  const quotedItems = order.quotation?.priceSnapshot?.length
                    ? order.quotation.priceSnapshot
                    : order.items;
                  const hasQuote = (order.quotation?.totalAmount || 0) > 0;
                  return (
                    <tr key={order.orderId}>
                      <td data-label="Order ID" className="num">
                        <div className="order-id-cell">
                          <span className="order-id-code">{order.orderId}</span>
                          {order.source === 'telegram' && (
                            <span className="order-source-tag">Telegram</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Customer">
                        <div className="order-cust-name">{order.customerName}</div>
                        {tgIdentity && (
                          <div className="order-cust-meta num">{tgIdentity}</div>
                        )}
                        {order.customerPhone && (
                          <div className="order-cust-meta num">{order.customerPhone}</div>
                        )}
                      </td>
                      <td data-label="Products & Qty">
                        <ul className="order-items-inline" role="list">
                          {quotedItems.map((item, idx) => (
                            <li key={`${item.name}-${idx}`}>
                              <span>{item.name}</span>{' '}
                              <span className="order-qty-pill num">
                                × {formatItemQuantity(item)}
                              </span>
                              {typeof item.unitPrice === 'number' && (
                                <span className="order-cust-meta num">
                                  {' '}
                                  ({fmtPrice(item.unitPrice)}/{item.unit || 'unit'} ={' '}
                                  {fmtPrice(item.subtotal)})
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td data-label="Total" className="num">
                        {hasQuote ? (
                          <strong>{fmtPrice(order.quotation.totalAmount)}</strong>
                        ) : (
                          <span className="order-muted">—</span>
                        )}
                      </td>
                      <td data-label="Notes" className="order-notes-cell">
                        {order.notes || <span className="order-muted">—</span>}
                      </td>
                      <td data-label="Requested" className="num order-time-cell">
                        {formatOrderTime(order.requestedAt)}
                      </td>
                      <td data-label="Status">
                        <div className="order-status-col">
                          <span className={`order-status order-status--${order.status}`}>
                            {STATUS_LABELS[order.status] || order.status}
                          </span>
                          {order.customerConfirmationStatus &&
                            order.customerConfirmationStatus !== 'not_required' && (
                              <span className="order-cust-meta">
                                {CONFIRMATION_LABELS[order.customerConfirmationStatus] ||
                                  order.customerConfirmationStatus}
                              </span>
                            )}
                        </div>
                      </td>
                      <td className="col-right">
                        <div className="order-actions">
                          {order.status === 'pending' && (
                            <>
                              <button
                                className="btn btn--primary btn--sm"
                                type="button"
                                disabled={isBusy}
                                onClick={() => onTransitionOrder(order.orderId, 'accept')}
                              >
                                Accept Order
                              </button>
                              <button
                                className="btn btn--secondary btn--sm order-reject-btn"
                                type="button"
                                disabled={isBusy}
                                onClick={() => onTransitionOrder(order.orderId, 'reject')}
                              >
                                Reject Order
                              </button>
                            </>
                          )}
                          {order.status === 'accepted' && (
                            <>
                              <button
                                className="btn btn--primary btn--sm"
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleOpenDetails(order)}
                              >
                                Mark as Completed
                              </button>
                              <button
                                className="btn btn--secondary btn--sm order-reject-btn"
                                type="button"
                                disabled={isBusy}
                                onClick={() => onTransitionOrder(order.orderId, 'cancel')}
                              >
                                Cancel
                              </button>
                            </>
                          )}
                          <button
                            className="link-btn"
                            type="button"
                            onClick={() => handleOpenDetails(order)}
                          >
                            Details
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-box">
            <p>
              No {STATUS_LABELS[filter]?.toLowerCase() || ''} order requests
              {q ? ' matching your search' : ''}.
            </p>
          </div>
        )}
      </div>

      <OrderDetailsModal
        order={activeOrder}
        busyId={busyId}
        onClose={handleCloseDetails}
        onTransition={onTransitionOrder}
      />

      <CreateOrderModal
        isOpen={createOpen}
        sampleWorkspace={sampleWorkspace}
        onClose={() => setCreateOpen(false)}
        onCreateOrder={onCreateOrder}
      />
    </section>
  );
}
