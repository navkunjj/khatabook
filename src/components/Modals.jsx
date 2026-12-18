import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { buildReminderMessage } from '../utils/reminderBuilder';
import { useI18n } from '../utils/i18n.jsx';

function useDialogSync(dialogRef, isOpen, onClose) {
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (isOpen && !dlg.open) {
      dlg.showModal();
      const first = dlg.querySelector('input, select, textarea');
      if (first) first.focus();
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

export function WorkspaceNotice({ children, phone = false }) {
  const { t } = useI18n();
  return (
    <p className="workspace-notice" role="note">
      <strong>{t('sampleWorkspaceTitle')}</strong>
      {' '}{children || (phone
        ? 'Use sample details only, e.g. a phone number like 0000000002.'
        : 'Use sample details only. Others can see saved changes.')}
    </p>
  );
}

export function CustomerModal({ isOpen, onClose, onCreateCustomer, sampleWorkspace }) {
  const { t } = useI18n();
  const dlgRef = useRef(null);
  const nameRef = useRef(null);
  const phoneRef = useRef(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [opening, setOpening] = useState('0');
  const [openingType, setOpeningType] = useState('udhaar');
  const [error, setError] = useState('');

  useDialogSync(dlgRef, isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setName('');
      setPhone('');
      setOpening('0');
      setOpeningType('udhaar');
      setError('');
    }
  }, [isOpen]);

  async function handleSubmit(e) {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanPhone = phone.trim();
    if (!cleanName || !cleanPhone) {
      setError('Enter both customer name and mobile number.');
      if (!cleanName) nameRef.current?.focus();
      else phoneRef.current?.focus();
      return;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      setError('Enter a mobile number with exactly 10 digits.');
      phoneRef.current?.focus();
      return;
    }
    setError('');
    const result = await onCreateCustomer({
      name: cleanName,
      phone: cleanPhone,
      opening: Math.max(0, Number(opening) || 0),
      openingType,
    });
    if (result.ok) onClose();
    else setError(result.message || 'Could not save the customer. Please try again.');
  }

  return (
    <dialog
      ref={dlgRef}
      className="modal"
      aria-labelledby="customer-modal-title"
      onClick={(e) => {
        if (e.target === dlgRef.current) onClose();
      }}
    >
      <form className="modal-card" onSubmit={handleSubmit} noValidate>
        <div className="modal-head">
          <h2 id="customer-modal-title">{t('addNewCustomerTitle')}</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label={t('close')}>
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="field">
            <label className="field-label" htmlFor="new-cust-name">
              {t('customerNameLabel')}
            </label>
            <input
              ref={nameRef}
              id="new-cust-name"
              type="text"
              placeholder="e.g. Suresh Tiwari"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={error && !name.trim() ? 'true' : undefined}
              required
            />
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="new-cust-phone">
                {t('mobileNumberLabel')}
              </label>
              <input
                ref={phoneRef}
                id="new-cust-phone"
                type="tel"
                placeholder="10-digit mobile number"
                inputMode="numeric"
                maxLength={10}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                aria-invalid={error && !/^\d{10}$/.test(phone.trim()) ? 'true' : undefined}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="new-cust-opening">
                {t('openingBalanceLabel')}
              </label>
              <input
                id="new-cust-opening"
                type="number"
                min="0"
                step="1"
                placeholder="0"
                value={opening}
                onChange={(e) => setOpening(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <span className="field-label">{t('openingBalanceTypeLabel')}</span>
            <div className="radio-pair">
              <label className="radio-card">
                <input
                  type="radio"
                  name="openingType"
                  value="udhaar"
                  checked={openingType === 'udhaar'}
                  onChange={() => setOpeningType('udhaar')}
                />
                <span>{t('openingUdhaar')}</span>
              </label>
              <label className="radio-card">
                <input
                  type="radio"
                  name="openingType"
                  value="jama"
                  checked={openingType === 'jama'}
                  onChange={() => setOpeningType('jama')}
                />
                <span>{t('openingDena')}</span>
              </label>
            </div>
          </div>

          <p className="form-error" role="alert">
            {error}
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn btn--primary" type="submit">
            {t('addCustomer')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function EntryModal({
  isOpen,
  initialType,
  sampleWorkspace,
  customers,
  selectedCustomerId,
  onClose,
  onSaveEntry,
}) {
  const { t } = useI18n();
  const dlgRef = useRef(null);
  const amountRef = useRef(null);
  const [entryType, setEntryType] = useState(initialType || 'udhaar');
  const [paymentMethod, setPaymentMethod] = useState('unknown');
  const defaultCustomerId = selectedCustomerId || customers[0]?.id || '';
  const [customerId, setCustomerId] = useState(defaultCustomerId);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useDialogSync(dlgRef, isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setEntryType(initialType || 'udhaar');
      setCustomerId(defaultCustomerId);
      setPaymentMethod('unknown');
      setAmount('');
      setNote('');
      setError('');
    }
  }, [isOpen, initialType, defaultCustomerId]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!customerId) {
      setError('Add a customer first before recording an entry.');
      return;
    }
    const num = Number(amount);
    if (!(num > 0)) {
      setError('Enter a valid ₹ amount greater than 0.');
      amountRef.current?.focus();
      return;
    }
    const saved = await onSaveEntry(customerId, entryType, num, note.trim(), paymentMethod);
    if (saved) onClose();
    else setError('Could not save this entry. Please try again.');
  }

  return (
    <dialog
      ref={dlgRef}
      className="modal"
      aria-labelledby="entry-modal-title"
      onClick={(e) => {
        if (e.target === dlgRef.current) onClose();
      }}
    >
      <form className="modal-card" onSubmit={handleSubmit} noValidate>
        <div className="modal-head">
          <h2 id="entry-modal-title">{t('addKhataEntryTitle')}</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label={t('close')}>
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="field">
            <span className="field-label">{t('whatHappenedLabel')}</span>
            <div className="radio-pair">
              <label className="radio-card">
                <input
                  type="radio"
                  name="modalEntryType"
                  value="udhaar"
                  checked={entryType === 'udhaar'}
                  onChange={() => setEntryType('udhaar')}
                />
                <span>{t('filterUdhaarGiven')}</span>
              </label>
              <label className="radio-card">
                <input
                  type="radio"
                  name="modalEntryType"
                  value="jama"
                  checked={entryType === 'jama'}
                  onChange={() => setEntryType('jama')}
                />
                <span>{t('filterPaymentReceived')}</span>
              </label>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="entry-cust-select">
              {t('selectCustomerLabel')}
            </label>
            <select
              id="entry-cust-select"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              disabled={customers.length === 0}
              required
            >
              {customers.length === 0 ? (
                <option value="">{t('noCustomersOption')}</option>
              ) : (
                customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone || t('noPhoneProvided')})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="entry-amount">
                {t('amountPlaceholder')}
              </label>
              <input
                ref={amountRef}
                id="entry-amount"
                type="number"
                min="0.01"
                step="0.01"
                placeholder="500"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={error ? 'true' : undefined}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="entry-note">
                {t('itemsOrNoteLabel')}
              </label>
              <input
                id="entry-note"
                type="text"
                placeholder="e.g. Milk, Bread, Cash"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>

          {entryType === 'jama' && (
            <div className="field">
              <label className="field-label" htmlFor="entry-payment-method">{t('paymentMethodLabel')}</label>
              <select id="entry-payment-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                <option value="unknown">{t('notRecorded')}</option><option value="cash">{t('cash')}</option><option value="upi">{t('upi')}</option>
              </select>
            </div>
          )}
          <p className="form-error" role="alert">
            {error}
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn btn--primary" type="submit">
            {t('saveEntry')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ReminderModal({ customer, shop, privateShop = false, onPreview, onClose, onSend }) {
  const { t } = useI18n();
  const dlgRef = useRef(null);
  const sendingRef = useRef(false);
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState('');
  const [isSendError, setIsSendError] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);

  useDialogSync(dlgRef, Boolean(customer), onClose);
  useEffect(() => {
    if (!customer) return;
    let active = true;
    setMessage(privateShop ? '' : buildReminderMessage(customer, shop).message);
    setFeedback('');
    setIsSendError(false);
    setSent(false);
    setPreviewLoading(privateShop && Boolean(customer.telegramChatId));
    if (privateShop && customer.telegramChatId) {
      onPreview(customer.id).then(({ message: preview }) => {
        if (active) setMessage(preview);
      }).catch((error) => {
        if (active) { setIsSendError(true); setFeedback(error.message || 'Could not load the current reminder.'); }
      }).finally(() => { if (active) setPreviewLoading(false); });
    }
    return () => { active = false; };
  }, [customer, shop, privateShop, onPreview]);

  async function sendReminder(e) {
    e.preventDefault();
    if (!customer?.telegramChatId || !message.trim() || previewLoading || sendingRef.current || sent) return;
    sendingRef.current = true;
    setSending(true);
    setIsSendError(false);
    setFeedback('');
    try {
      await onSend(customer.id, message.trim());
      setSent(true);
      setFeedback('Reminder sent through the Telegram bot.');
    } catch (error) {
      setIsSendError(true);
      setFeedback(error.status === 404 && !error.code
        ? 'The running backend does not have Telegram reminders yet. Restart it and try again.'
        : error.message || 'Telegram could not confirm the send. Check the chat before retrying.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <dialog ref={dlgRef} className="modal" aria-labelledby="reminder-modal-title"
      onCancel={(e) => { if (sendingRef.current) e.preventDefault(); }}
      onClick={(e) => { if (e.target === dlgRef.current && !sendingRef.current) onClose(); }}>
      <form className="modal-card" onSubmit={sendReminder}>
        <div className="modal-head">
          <h2 id="reminder-modal-title">{t('telegramReminderTitle')}</h2>
          <button className="icon-btn" type="button" onClick={onClose} disabled={sending} aria-label={t('close')}><CloseIcon /></button>
        </div>
        <div className="modal-body">
          <div className="wa-preview-meta">
            <span>{t('toLabel')} <strong>{customer?.name}</strong></span>
            {customer?.telegramUsername && <span>@{customer.telegramUsername}</span>}
          </div>
          {!customer?.telegramChatId && <p>{t('mustStartBot')}</p>}
          <div className="field">
            <label className="field-label" htmlFor="telegram-message-text">{t('messagePreviewLabel')}</label>
            <textarea id="telegram-message-text" rows={4} maxLength={1000} value={message}
              disabled={sending || sent || previewLoading} readOnly={privateShop} onChange={(e) => setMessage(e.target.value)} required />
          </div>
          <p className={`wa-status${isSendError ? ' reminder-feedback--error' : ''}`} role={isSendError ? 'alert' : 'status'}>{previewLoading ? t('checkingBalance') : feedback}</p>
        </div>
        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={onClose} disabled={sending}>{sent ? t('done') : t('cancel')}</button>
          <button className="btn btn--primary" type="submit" disabled={!customer?.telegramChatId || !message.trim() || previewLoading || sending || sent}>
            {sending ? t('sending') : sent ? t('sent') : t('sendViaTelegram')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
