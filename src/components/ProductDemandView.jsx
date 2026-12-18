import { useEffect, useState } from 'react';
import { InventoryIcon } from './Icons';
import { useI18n } from '../utils/i18n.jsx';
import './product-demand.css';

const date = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});
const prettyDate = (value) => value && Number.isFinite(new Date(value).getTime()) ? date.format(new Date(value)) : '—';

export default function ProductDemandView() {
  const { t } = useI18n();
  const reasons = { out_of_stock: t('reasonOutOfStock'), unknown_product: t('reasonNotStocked') };
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState({ products: [], status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    setData({ products: [], status: 'loading' });
    fetch('/api/product-demand', { credentials: 'same-origin', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error('Demand unavailable');
        const response = await res.json();
        if (!Array.isArray(response?.products)) throw new Error('Unexpected response');
        return response.products;
      })
      .then((products) => {
        if (!controller.signal.aborted) setData({ products, status: 'ready' });
      })
      .catch(() => {
        if (!controller.signal.aborted) setData({ products: [], status: 'error' });
      });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    const timer = setInterval(() => setAttempt((n) => n + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section className="demand-view" aria-labelledby="stock-demand-title">
      <header className="demand-header">
        <h1 id="stock-demand-title">{t('stockDemandTitle')}</h1>
        <span className="demand-period">{t('allRequests')}</span>
      </header>
      {data.status === 'loading' && <p className="demand-state" role="status">{t('loadingDemand')}</p>}
      {data.status === 'error' && (
        <div className="demand-state" role="alert">
          {t('demandError')}{' '}
          <button className="demand-retry" type="button" onClick={() => setAttempt((n) => n + 1)}>{t('tryAgain')}</button>
        </div>
      )}
      {data.status === 'ready' && !data.products.length && (
        <div className="demand-state">
          <InventoryIcon /> <span>{t('noDemandYet')}</span>
        </div>
      )}
      {!!data.products.length && (
        <ul className="demand-list">
          {data.products.map((item) => (
            <li className="demand-row" key={item.productName + ':' + item.reason}>
              <div className="demand-product">
                <strong>{item.productName}</strong>
                <span className={'demand-badge ' + (item.reason === 'out_of_stock' ? 'demand-badge--out' : '')}>
                  {reasons[item.reason] || t('reasonUnavailable')}
                </span>
                {item.uniqueCustomers >= 3 && <span className="demand-badge demand-badge--priority">{t('highDemand')}</span>}
              </div>
              <dl className="demand-metrics">
                <div><dt>{t('customersLabel')}</dt><dd>{item.uniqueCustomers}</dd></div>
                <div><dt>{t('requestsLabel')}</dt><dd>{item.requestCount}</dd></div>
                <div><dt>{t('lastRequestLabel')}</dt><dd>{prettyDate(item.lastRequestedAt)}</dd></div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

