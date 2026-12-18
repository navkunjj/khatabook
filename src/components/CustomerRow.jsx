import { fmtINR } from '../data/initialKhata';
import { telegramHandle } from '../utils/customerContact';
import { formatLedgerText, useI18n } from '../utils/i18n.jsx';

export function CustomerRow({ customer, isActive = false, mode = 'hisaab', onAction, privateShop = false }) {
  const { t } = useI18n();
  const balClass =
    customer.balance > 0 ? 'cust-bal--lena' : customer.balance < 0 ? 'cust-bal--dena' : '';
  const balLabel =
    customer.balance > 0 ? t('lenaHai') : customer.balance < 0 ? t('denaHai') : t('settled');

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
          {t('lastPrefix')} {formatLedgerText(customer.lastTx)}
          {customer.orderCount > 0 && ` · ${t('ordersCountLabel')} ${customer.orderCount}`}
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
          {mode === 'reminder'
            ? (customer.telegramChatId ? t('previewTelegramReminder') : t('telegramNotLinked'))
            : t('viewHisaab')}
        </button>
      </div>
    </li>
  );
}
