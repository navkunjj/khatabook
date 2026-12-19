import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { WorkspaceNotice } from './Modals';
import { formatIndiaDateTime } from '../utils/businessTime';
import { telegramHandle } from '../utils/customerContact';
import { useI18n } from '../utils/i18n.jsx';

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

const formatOrderTime = formatIndiaDateTime;

function customerDisplayName(order, linkedCustomer) {
  return order.customerName?.trim() || linkedCustomer?.name?.trim() || 'Customer name not recorded';
}

function orderSourceLabel(source) {
  if (source === 'telegram') return 'Telegram';
  if (source === 'web') return 'Shop entry';
  return 'Source not recorded';
}

function orderTelegramHandle(order, linkedCustomer, privateShop) {
  return privateShop && order.source === 'telegram'
    ? telegramHandle(order.telegram?.username) || telegramHandle(linkedCustomer?.telegramUsername)
    : '';
}

function khataLabel(order) {
  return order.customerId ? 'Ledger unavailable' : 'Not linked to a ledger';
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

export function OrderDetailsModal({ order, linkedCustomer, onViewHisaab, busyId, onClose, onTransition, privateShop, completionOnly = false }) {
  const { t } = useI18n();
  const dlgRef = useRef(null);
  const statusLabels = {
    open: t('statusOpen'),
    awaiting_confirmation: t('statusAwaitingConfirmation'),
    pending: t('statusPending'),
    accepted: t('statusAccepted'),
    rejected: t('statusRejected'),
    completed: t('statusCompleted'),
    cancelled: t('statusCancelled'),
    expired: t('statusExpired'),
  };
  const confLabels = {
    not_required: t('confNotRequired'),
    pending: t('confPending'),
    confirmed: t('confConfirmed'),
    cancelled: t('confCancelled'),
    expired: t('confExpired'),
    reconfirmation_required: t('confReconfirm'),
  };
  const [actionNote, setActionNote] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [partialAmount, setPartialAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [paymentError, setPaymentError] = useState('');

  useDialogSync(dlgRef, Boolean(order), onClose);

  useEffect(() => {
    setActionNote('');
    setPaymentError('');
    const settled = order?.settlement;
    setPaymentMode(settled ? (settled.paidPaise === 0 ? 'udhaar' : settled.paidPaise === settled.totalPaise ? 'paid' : 'partial') : '');
    setPartialAmount(settled?.paidPaise > 0 ? String(settled.paidPaise / 100) : '');
    setPaymentMethod(['cash', 'upi'].includes(settled?.paymentMethod) ? settled.paymentMethod : '');
  }, [order?.orderId, order?.settlement?.revision]);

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
      if (paymentMode !== 'udhaar' && !['cash', 'upi'].includes(paymentMethod)) {
        return setPaymentError('Choose Cash or UPI for the amount received.');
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
                {t('orderModalTitle', { orderId: order.orderId })}
              </h2>
            </div>
            <div className="order-modal-head-right">
              <span className={`order-status order-status--${order.status}`}>
                {statusLabels[order.status] || order.status}
              </span>
              <button className="icon-btn" type="button" onClick={onClose} aria-label={t('close')}>
                <CloseIcon />
              </button>
            </div>
          </div>

          <div className="modal-body">
            <div className="order-detail-grid">
              <div className="order-detail-cell">
                <span className="order-detail-label">{t('colCustomer')}</span>
                <span className="order-detail-val">{customerDisplayName(order, linkedCustomer)}</span>
                {orderTelegramHandle(order, linkedCustomer, privateShop) && <span className="order-cust-meta">{orderTelegramHandle(order, linkedCustomer, privateShop)}</span>}
                {linkedCustomer && onViewHisaab ? (
                  <button className="link-btn order-khata-link" type="button" onClick={() => onViewHisaab(linkedCustomer)}>
                    {t('viewHisaab')}
                  </button>
                ) : <span className="order-cust-meta">{order.customerId ? t('khataUnavailable') : t('notLinkedKhata')}</span>}
              </div>
              <div className="order-detail-cell">
                <span className="order-detail-label">Source</span>
                <span className="order-detail-val">{order.source === 'web' ? t('shopEntrySource') : orderSourceLabel(order.source)}</span>
              </div>
              <div className="order-detail-cell">
                <span className="order-detail-label">{t('colRequestedIst')}</span>
                <span className="order-detail-val num">{formatOrderTime(order.requestedAt)}</span>
              </div>
              <div className="order-detail-cell">
                <span className="order-detail-label">{t('colOrder')}</span>
                <span className="order-detail-val num">{order.orderId}</span>
              </div>
            </div>

            <div className="order-section">
              <div className="order-section-title">
                {t('orderedProductsQty')}
                {order.quotation?.totalAmount > 0
                  ? ` · ${t('colTotalAmount')}: ${fmtPrice(order.quotation.totalAmount)}`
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
              {t('statusLabel')}:{' '}
              <strong>
                {confLabels[order.customerConfirmationStatus] ||
                  order.customerConfirmationStatus ||
                  t('confConfirmed')}
              </strong>
            </div>

            <div className="order-section">
              <div className="order-section-title">{t('statusHistory')}</div>
              <ul className="order-history-list" role="list">
                {(order.statusHistory || []).map((entry, idx) => (
                  <li key={`${entry.status}-${idx}`} className="order-history-item">
                    <div className="order-history-top">
                      <span className={`order-status order-status--${entry.status}`}>
                        {statusLabels[entry.status] || entry.status}
                      </span>
                      <span className="order-history-time num">
                        {formatOrderTime(entry.changedAt)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {canPost && ['accepted', 'completed'].includes(order.status) && (
              <div className="order-section">
                <div className="order-section-title">Payment and customer ledger</div>
                {syncPending ? <p role="alert">Payment was saved, but the ledger update is pending. Retry below.</p> : (
                  <>
                    <div className="field-row">
                      <div className="field">
                        <label className="field-label" htmlFor="order-payment-mode">Payment status</label>
                        <select id="order-payment-mode" value={paymentMode} disabled={isBusy}
                          onChange={(e) => { setPaymentMode(e.target.value); setPaymentError(''); }}>
                          <option value="">Choose payment status</option>
                          <option value="paid">Paid in full</option>
                          <option value="partial">Partially paid</option>
                          <option value="udhaar">Credit (unpaid)</option>
                        </select>
                      </div>
                      {['paid', 'partial'].includes(paymentMode) && (
                        <div className="field">
                          <label className="field-label" htmlFor="order-payment-method">Payment received by</label>
                          <select id="order-payment-method" value={paymentMethod} disabled={isBusy}
                            required onChange={(e) => { setPaymentMethod(e.target.value); setPaymentError(''); }}>
                            <option value="">Choose Cash or UPI</option>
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
                    {order.status === 'completed' && order.settlement?.paidPaise > 0 && !paymentMethod && (
                      <p className="order-cust-meta">Method not recorded. Select Cash or UPI to classify this receipt.</p>
                    )}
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
                  {t('rejectOrder')}
                </button>
                <button
                  className="btn btn--primary btn--sm"
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction('accept')}
                >
                  {t('acceptOrder')}
                </button>
              </>
            )}
            {order.status === 'accepted' && (
              <>
                {!completionOnly && <button
                  className="btn btn--secondary btn--sm order-reject-btn"
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction('cancel')}
                >
                  {t('cancelAndRestore')}
                </button>}
                <button
                  className="btn btn--primary btn--sm"
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction('complete')}
                >
                  {t('completeOrderBtn')}
                </button>
              </>
            )}
            {order.status === 'completed' && canPost && (
              <button className="btn btn--primary btn--sm" type="button" disabled={isBusy}
                onClick={() => runAction('payment')}>
                {syncPending ? 'Retry Ledger Sync' : 'Save Payment Correction'}
              </button>
            )}
            <button className="btn btn--secondary btn--sm" type="button" onClick={onClose}>
              {t('close')}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

function CreateOrderModal({ isOpen, onClose, onCreateOrder, sampleWorkspace }) {
  const { t } = useI18n();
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
          <h2 id="create-order-title">{t('newOrderModalTitle')}</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label={t('close')}>
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          {sampleWorkspace && <WorkspaceNotice phone />}
          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="order-cust-name">
                {t('customerNameLabel')}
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
                {t('mobileNumberLabel')}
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
              <span className="field-label">{t('orderedProductsQty')}</span>
              <button
                className="link-btn"
                type="button"
                onClick={addItemRow}
                disabled={items.length >= 20}
              >
                {t('addItem')}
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
              {t('customerNotesOpt')}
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
            {t('cancel')}
          </button>
          <button className="btn btn--primary" type="submit" disabled={submitting}>
            {submitting ? t('saving') : t('createOrderSubmit')}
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
  customers,
  onViewCustomerHisaab,
  sampleWorkspace,
  privateShop = false,
}) {
  const { t } = useI18n();
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const tabLabels = {
    open: t('tabOpenOrders'),
    awaiting_confirmation: t('tabAwaitingConfirmation'),
    pending: t('tabPendingOrders'),
    accepted: t('tabAcceptedOrders'),
    rejected: t('tabRejectedOrders'),
    completed: t('tabCompletedOrders'),
    cancelled: t('tabCancelled'),
  };
  const statusLabels = {
    open: t('statusOpen'),
    awaiting_confirmation: t('statusAwaitingConfirmation'),
    pending: t('statusPending'),
    accepted: t('statusAccepted'),
    rejected: t('statusRejected'),
    completed: t('statusCompleted'),
    cancelled: t('statusCancelled'),
    expired: t('statusExpired'),
  };
  const confLabels = {
    not_required: t('confNotRequired'),
    pending: t('confPending'),
    confirmed: t('confConfirmed'),
    cancelled: t('confCancelled'),
    expired: t('confExpired'),
    reconfirmation_required: t('confReconfirm'),
  };
  const [selectedOrderSnapshot, setSelectedOrderSnapshot] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);

  const customersById = new Map((customers || []).filter((c) => c.id).map((c) => [c.id, c]));
  const q = searchQuery.trim().toLowerCase();
  const filtered = orders.filter((order) => {
    if (filter === 'open' ? !OPEN_ORDER_STATUSES.includes(order.status) : order.status !== filter) return false;
    if (!q) return true;
    const productsText = (order.items || [])
      .map((item) => `${item.name} ${item.quantity} ${item.unit || ''}`)
      .join(' ');
    return `${order.orderId} ${customerDisplayName(order, customersById.get(order.customerId))} ${orderSourceLabel(order.source)} ${productsText}`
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

  function viewCustomerHisaab(customer) {
    handleCloseDetails();
    onViewCustomerHisaab?.(customer);
  }

  function handleCloseDetails() {
    setSelectedOrderId('');
    setSelectedOrderSnapshot(null);
  }

  return (
    <section className="view-pane" aria-label={t('ordersAria')}>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('ordersTitle')}</h1>
          <p className="page-sub">
            {t('ordersSubtitle')}
          </p>
        </div>
        <div className="orders-head-actions">
          <button className="btn btn--secondary btn--sm" type="button" onClick={onRefresh}>
            {t('refresh')}
          </button>
          <button className="btn btn--primary btn--sm" type="button" onClick={() => setCreateOpen(true)}>
            {t('newOrderBtn')}
          </button>
        </div>
      </div>

      <div className="orders-toolbar">
        <div className="seg-group orders-seg-group" role="group" aria-label={t('ordersAria')}>
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              className="seg-btn"
              type="button"
              aria-pressed={String(filter === tab.id)}
              onClick={() => onFilterChange(tab.id)}
            >
              {tabLabels[tab.id] || tab.label} ({counts?.[tab.id] ?? (tab.id === 'open'
                ? OPEN_ORDER_STATUSES.reduce((total, status) => total + (counts?.[status] || 0), 0)
                : 0)})
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        {loading ? (
          <div className="empty-box">
            <p>{t('loadingOrders')}</p>
          </div>
        ) : filtered.length > 0 ? (
          <div className="table-wrap">
            <table className="tx-table orders-table">
              <thead>
                <tr>
                  <th scope="col">{t('colCustomer')}</th>
                  <th scope="col">{t('colOrder')}</th>
                  <th scope="col">{t('colProductsQty')}</th>
                  <th scope="col">{t('colTotalAmount')}</th>
                  <th scope="col">{t('colRequestedIst')}</th>
                  <th scope="col">{t('colStatus')}</th>
                  <th scope="col" className="col-right">
                    {t('colActions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((order) => {
                  const linkedCustomer = customersById.get(order.customerId);
                  const username = orderTelegramHandle(order, linkedCustomer, privateShop);
                  const isBusy = busyId === order.orderId;
                  const quotedItems = order.quotation?.priceSnapshot?.length
                    ? order.quotation.priceSnapshot
                    : order.items;
                  const hasQuote = (order.quotation?.totalAmount || 0) > 0;
                  return (
                    <tr key={order.orderId}>
                      <td data-label={t('colCustomer')}>
                        <div className="order-customer-summary">
                          <span className="order-cust-name">{customerDisplayName(order, linkedCustomer)}</span>
                          {username && <span className="order-cust-meta">{username}</span>}
                          <span className="order-source-tag">{order.source === 'web' ? t('shopEntrySource') : orderSourceLabel(order.source)}</span>
                          {linkedCustomer && onViewCustomerHisaab ? (
                            <button className="link-btn order-khata-link" type="button"
                              onClick={() => viewCustomerHisaab(linkedCustomer)}>
                              {t('viewHisaab')}
                            </button>
                          ) : <span className="order-cust-meta">{order.customerId ? t('khataUnavailable') : t('notLinkedKhata')}</span>}
                        </div>
                      </td>
                      <td data-label={t('colOrder')} className="num">
                        <span className="order-id-code">{order.orderId}</span>
                      </td>
                      <td data-label={t('colProductsQty')}>
                        <ul className="order-items-inline" role="list">
                          {quotedItems.slice(0, 3).map((item, idx) => (
                            <li key={`${item.name}-${idx}`}>
                              <span>{item.name}</span>{' '}
                              <span className="order-qty-pill num">
                                × {formatItemQuantity(item)}
                              </span>
                            </li>
                          ))}
                          {quotedItems.length > 3 && <li className="order-cust-meta">+{quotedItems.length - 3} more</li>}
                        </ul>
                      </td>
                      <td data-label={t('colTotalAmount')} className="num">
                        {hasQuote ? (
                          <strong>{fmtPrice(order.quotation.totalAmount)}</strong>
                        ) : (
                          <span className="order-muted">—</span>
                        )}
                      </td>
                      <td data-label={t('colRequestedIst')} className="num order-time-cell">
                        {formatOrderTime(order.requestedAt)}
                      </td>
                      <td data-label={t('colStatus')}>
                        <div className="order-status-col">
                          <span className={`order-status order-status--${order.status}`}>
                            {statusLabels[order.status] || order.status}
                          </span>
                          {order.customerConfirmationStatus &&
                            order.customerConfirmationStatus !== 'not_required' && (
                              <span className="order-cust-meta">
                                {confLabels[order.customerConfirmationStatus] ||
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
                                {t('acceptOrder')}
                              </button>
                              <button
                                className="btn btn--secondary btn--sm order-reject-btn"
                                type="button"
                                disabled={isBusy}
                                onClick={() => onTransitionOrder(order.orderId, 'reject')}
                              >
                                {t('rejectOrder')}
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
                                {t('completeOrderBtn')}
                              </button>
                              <button
                                className="btn btn--secondary btn--sm order-reject-btn"
                                type="button"
                                disabled={isBusy}
                                onClick={() => onTransitionOrder(order.orderId, 'cancel')}
                              >
                                {t('cancel')}
                              </button>
                            </>
                          )}
                          <button
                            className="link-btn"
                            type="button"
                            onClick={() => handleOpenDetails(order)}
                          >
                            {t('details')}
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
              {q
                ? t('noOrdersInTabSearch', { status: (statusLabels[filter] || '').toLowerCase() })
                : t('noOrdersInTab', { status: (statusLabels[filter] || '').toLowerCase() })}
            </p>
          </div>
        )}
      </div>

      <OrderDetailsModal
        order={activeOrder}
        privateShop={privateShop}
        linkedCustomer={customersById.get(activeOrder?.customerId)}
        onViewHisaab={onViewCustomerHisaab ? viewCustomerHisaab : undefined}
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
