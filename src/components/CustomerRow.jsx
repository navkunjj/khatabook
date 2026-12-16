import { fmtINR } from '../data/initialKhata';

export function CustomerRow({ customer, isActive = false, mode = 'hisaab', onAction }) {
  const balClass =
    customer.balance > 0 ? 'cust-bal--lena' : customer.balance < 0 ? 'cust-bal--dena' : '';
  const balLabel =
    customer.balance > 0 ? 'Lena Hai' : customer.balance < 0 ? 'Dena Hai' : 'Settled';

  return (
    <li className="cust-row" data-active={String(isActive)}>
      <div className="cust-info">
        <div className="cust-name-line">
          <span className="cust-name">{customer.name}</span>
          <span className="cust-phone num">{customer.phone}</span>
        </div>
        <div className="cust-last">Last: {customer.lastTx}</div>
      </div>

      <div className="cust-right">
        <div className="cust-bal-wrap">
          <div className={`cust-bal num ${balClass}`}>{fmtINR(customer.balance)}</div>
          <div className="cust-bal-tag">{balLabel}</div>
        </div>
        <button
          type="button"
          className="view-hisaab-btn"
          onClick={() => onAction(customer)}
        >
          {mode === 'reminder' ? 'Send Reminder' : 'View Hisaab'}
        </button>
      </div>
    </li>
  );
}
