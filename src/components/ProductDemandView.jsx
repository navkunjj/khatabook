import { useEffect, useState } from 'react';
import { InventoryIcon } from './Icons';
import { useI18n } from '../utils/i18n.jsx';
import { productDemandApi, productsApi } from '../api';
import './product-demand.css';

const date = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});
const prettyDate = (value) => value && Number.isFinite(new Date(value).getTime()) ? date.format(new Date(value)) : '—';

export default function ProductDemandView({ onProductAdded, onDemandChanged } = {}) {
  const { t } = useI18n();
  const reasons = { out_of_stock: t('reasonOutOfStock'), unknown_product: t('reasonNotStocked') };
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState({ products: [], status: 'loading' });
  const [adding, setAdding] = useState(null);
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [unit, setUnit] = useState('piece');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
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

  async function dismiss(item) {
    setBusy(item.productName);
    setError('');
    try {
      await productDemandApi.dismiss(item.productName);
      setData((current) => ({ ...current, products: current.products.filter((row) => row.productName !== item.productName) }));
      onDemandChanged?.();
    } catch (err) {
      setError(err.message || 'Could not remove this demand item.');
    } finally { setBusy(''); }
  }

  async function addToInventory(item, event) {
    event.preventDefault();
    const sellingPrice = Number(price);
    const totalStock = Number(stock);
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0 || !Number.isFinite(totalStock) || totalStock < 0 || !unit.trim()) {
      setError('Enter a valid price, received stock, and unit.');
      return;
    }
    setBusy(item.productName);
    setError('');
    try {
      await productsApi.create({ name: item.productName, category: 'General', sellingPrice, totalStock, unit: unit.trim(), lowStockThreshold: 5, active: true });
      setAdding(null); setPrice(''); setStock(''); setUnit('piece');
      onProductAdded?.();
      try {
        await productDemandApi.dismiss(item.productName);
        setData((current) => ({ ...current, products: current.products.filter((row) => row.productName !== item.productName) }));
        onDemandChanged?.();
      } catch {
        setError('Product inventory mein save ho gaya, lekin demand remove nahi hui. Is item ko manually dismiss karein.');
      }
    } catch (err) {
      setError(err.message || 'Could not add this item to inventory.');
    } finally { setBusy(''); }
  }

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
      {error && <p className="demand-state" role="alert">{error}</p>}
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
              <div className="demand-actions">
                {adding === item.productName ? (
                  <form className="demand-add-form" onSubmit={(event) => addToInventory(item, event)}>
                    <input aria-label="Selling price" type="number" min="0" step="0.01" placeholder="Price" value={price} onChange={(event) => setPrice(event.target.value)} required />
                    <input aria-label="Received stock" type="number" min="0" step="0.001" placeholder="Stock received" value={stock} onChange={(event) => setStock(event.target.value)} required />
                    <input aria-label="Unit" value={unit} onChange={(event) => setUnit(event.target.value)} required />
                    <button className="btn btn--primary btn--sm" disabled={busy === item.productName}>Save to inventory</button>
                    <button className="link-btn" type="button" onClick={() => setAdding(null)}>Cancel</button>
                  </form>
                ) : (
                  <>
                    <button className="btn btn--primary btn--sm" type="button" onClick={() => { setAdding(item.productName); setError(''); }}>Add to inventory</button>
                    <button className="link-btn" type="button" disabled={busy === item.productName} onClick={() => dismiss(item)}>Dismiss</button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

