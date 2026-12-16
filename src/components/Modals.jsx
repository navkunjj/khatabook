import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { buildReminderMessage } from '../utils/reminderBuilder';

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

export function CustomerModal({ isOpen, onClose, onCreateCustomer }) {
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
    const saved = await onCreateCustomer({
      name: cleanName,
      phone: cleanPhone,
      opening: Math.max(0, Number(opening) || 0),
      openingType,
    });
    if (saved) onClose();
    else setError('Could not save the customer. Please check the connection and try again.');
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
          <h2 id="customer-modal-title">Add New Customer</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="field">
            <label className="field-label" htmlFor="new-cust-name">
              Customer name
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
                Mobile number
              </label>
              <input
                ref={phoneRef}
                id="new-cust-phone"
                type="tel"
                placeholder="+91 98110 22345"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                aria-invalid={error && !phone.trim() ? 'true' : undefined}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="new-cust-opening">
                Opening balance (₹)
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
            <span className="field-label">Opening balance type</span>
            <div className="radio-pair">
              <label className="radio-card">
                <input
                  type="radio"
                  name="openingType"
                  value="udhaar"
                  checked={openingType === 'udhaar'}
                  onChange={() => setOpeningType('udhaar')}
                />
                <span>Lena Hai (Udhaar)</span>
              </label>
              <label className="radio-card">
                <input
                  type="radio"
                  name="openingType"
                  value="jama"
                  checked={openingType === 'jama'}
                  onChange={() => setOpeningType('jama')}
                />
                <span>Dena Hai (Advance)</span>
              </label>
            </div>
          </div>

          <p className="form-error" role="alert">
            {error}
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" type="submit">
            Add Customer
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function EntryModal({
  isOpen,
  initialType,
  customers,
  selectedCustomerId,
  onClose,
  onSaveEntry,
}) {
  const dlgRef = useRef(null);
  const amountRef = useRef(null);
  const [entryType, setEntryType] = useState(initialType || 'udhaar');
  const [customerId, setCustomerId] = useState(selectedCustomerId || customers[0]?.id || '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useDialogSync(dlgRef, isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setEntryType(initialType || 'udhaar');
      setCustomerId(selectedCustomerId || customers[0]?.id || '');
      setAmount('');
      setNote('');
      setError('');
    }
  }, [isOpen, initialType, selectedCustomerId, customers]);

  async function handleSubmit(e) {
    e.preventDefault();
    const num = Number(amount);
    if (!(num > 0)) {
      setError('Enter a valid ₹ amount greater than 0.');
      amountRef.current?.focus();
      return;
    }
    const saved = await onSaveEntry(customerId, entryType, num, note.trim());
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
          <h2 id="entry-modal-title">Add Khata Entry</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="field">
            <span className="field-label">What happened?</span>
            <div className="radio-pair">
              <label className="radio-card">
                <input
                  type="radio"
                  name="modalEntryType"
                  value="udhaar"
                  checked={entryType === 'udhaar'}
                  onChange={() => setEntryType('udhaar')}
                />
                <span>Udhaar Diya (Given)</span>
              </label>
              <label className="radio-card">
                <input
                  type="radio"
                  name="modalEntryType"
                  value="jama"
                  checked={entryType === 'jama'}
                  onChange={() => setEntryType('jama')}
                />
                <span>Payment Mila (Received)</span>
              </label>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="entry-cust-select">
              Select customer
            </label>
            <select
              id="entry-cust-select"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              required
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.phone})
                </option>
              ))}
            </select>
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="entry-amount">
                Amount (₹)
              </label>
              <input
                ref={amountRef}
                id="entry-amount"
                type="number"
                min="1"
                step="1"
                placeholder="500"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={error ? 'true' : undefined}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="entry-note">
                Items or note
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

          <p className="form-error" role="alert">
            {error}
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" type="submit">
            Save Entry
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ReminderModal({ customer, shop, memoryState, onClose }) {
  const dlgRef = useRef(null);
  const [message, setMessage] = useState('');
  const [appliedPrefs, setAppliedPrefs] = useState([]);
  const [copyStatus, setCopyStatus] = useState('');

  useDialogSync(dlgRef, Boolean(customer), onClose);

  useEffect(() => {
    if (customer) {
      const built = buildReminderMessage(
        customer,
        shop,
        memoryState?.memories,
        memoryState?.briefing
      );
      setMessage(built.message);
      setAppliedPrefs(built.applied);
      setCopyStatus('');
    }
  }, [customer, shop, memoryState]);

  const cleanDigits = customer ? customer.phone.replace(/\D/g, '') : '';
  const waHref = customer ? `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}` : '#';

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopyStatus('Message copied to clipboard.');
    } catch {
      setCopyStatus('Select and copy the message above.');
    }
  }

  return (
    <dialog
      ref={dlgRef}
      className="modal"
      aria-labelledby="reminder-modal-title"
      onClick={(e) => {
        if (e.target === dlgRef.current) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-head">
          <h2 id="reminder-modal-title">WhatsApp Payment Reminder</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="wa-preview-meta">
            <span>
              To: <strong>{customer?.name}</strong>
            </span>
            <span className="num">{customer?.phone}</span>
          </div>

          {appliedPrefs.length > 0 && (
            <div className="wa-memory-tag" role="status">
              Using remembered preference: {appliedPrefs[0]}
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="wa-message-text">
              Message preview
            </label>
            <textarea
              id="wa-message-text"
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>

          <p className="wa-status" aria-live="polite">
            {copyStatus}
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={handleCopy}>
            Copy Message
          </button>
          <a
            className="btn btn--primary"
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open WhatsApp
          </a>
        </div>
      </div>
    </dialog>
  );
}
