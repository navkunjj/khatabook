import { fmtINR } from '../data/initialKhata';
import { telegramHandle } from '../utils/customerContact';

export function CustomerRow({ customer, isActive = false, mode = 'hisaab', onAction, privateShop = false }) {
  const balClass =
    customer.balance > 0 ? 'cust-bal--lena' : customer.balance < 0 ? 'cust-bal--dena' : '';
  const balLabel =
    customer.balance > 0 ? 'Lena Hai' : customer.balance < 0 ? 'Dena Hai' : 'Settled';

  const username = privateShop ? telegramHandle(customer.telegramUsername) : '';

  return (
    <li className="cust-row" data-active={String(isActive)}>
      <div className="cust-info">
        <div className="cust-name-line">
          <span className="cust-name">{customer.name}</span>
          {customer.phone && <span className="cust-phone num">{customer.phone}</span>}
          {customer.telegramChatId && <span className="order-source-tag">Telegram</span>}
        </div>
        <div className="cust-last">
          Last: {customer.lastTx}
          {customer.orderCount > 0 && ` · Orders: ${customer.orderCount}`}
          {username && ` \u00b7 ${username}`}
        </div>
      </div>

      <div className="cust-right">
        <div className="cust-bal-wrap">
          <div className={`cust-bal num ${balClass}`}>{fmtINR(customer.balance)}</div>
          <div className="cust-bal-tag">{balLabel}</div>
        </div>
        <button
          type="button"
          className="view-hisaab-btn"
          disabled={mode === 'reminder' && !customer.telegramChatId}
          onClick={() => onAction(customer)}
        >
          {mode === 'reminder' ? (customer.telegramChatId ? 'Preview Telegram Reminder' : 'Telegram not linked') : 'View Hisaab'}
        </button>
      </div>
    </li>
  );
}
