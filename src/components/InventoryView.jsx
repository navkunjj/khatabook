import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { useI18n } from '../utils/i18n.jsx';

const UNITS = [
  '1kg',
  '5kg',
  '1L',
  '500ml',
  '250g',
  '100g',
  '1 packet',
  '6 pieces',
  'kg',
  'gram',
  'litre',
  'ml',
  'packet',
  'piece',
  'dozen',
  'bottle',
  'box',
  'pouch',
];

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'low_stock', label: 'Low Stock' },
  { id: 'out_of_stock', label: 'Out of Stock' },
  { id: 'inactive', label: 'Inactive' },
];

function fmtPrice(val) {
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(val) || 0)}`;
}

function fmtStock(amount, unit) {
  const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(Number(amount) || 0);
  const label = String(unit || 'unit').trim();
  return /^\d/u.test(label) ? `${number} × ${label}` : `${number} ${label}`;
}

function pricePerWeight(product) {
  const match = /^\s*(\d+(?:\.\d+)?)?\s*(kg|g|gram|grams)\s*$/i.exec(product.unit || '');
  if (!match) return `${fmtPrice(product.sellingPrice)} / ${product.unit}`;
  const weight = Number(match[1] || 1) * (/^kg$/i.test(match[2]) ? 1 : 0.001);
  return weight > 0 ? `${fmtPrice(Number(product.sellingPrice) / weight)} / kg` : `${fmtPrice(product.sellingPrice)} / ${product.unit}`;
}

function fmtDate(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(d)
    .replace(',', '');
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

function ProductFormModal({ isOpen, editingProduct, onClose, onSaveProduct, onDeleteProduct }) {
  const { t } = useI18n();
  const dlgRef = useRef(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Grains & Flour');
  const [description, setDescription] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [unit, setUnit] = useState('kg');
  const [totalStock, setTotalStock] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('5');
  const [aliases, setAliases] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useDialogSync(dlgRef, isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    if (editingProduct) {
      setName(editingProduct.name || '');
      setCategory(editingProduct.category || 'General');
      setDescription(editingProduct.description || '');
      setSellingPrice(String(editingProduct.sellingPrice ?? ''));
      setUnit(editingProduct.unit || 'piece');
      setTotalStock(String(editingProduct.totalStock ?? 0));
      setLowStockThreshold(String(editingProduct.lowStockThreshold ?? 5));
      setAliases((editingProduct.aliases || []).join(', '));
      setActive(Boolean(editingProduct.active));
    } else {
      setName('');
      setCategory('Grains & Flour');
      setDescription('');
      setSellingPrice('');
      setUnit('kg');
      setTotalStock('0');
      setLowStockThreshold('5');
      setAliases('');
      setActive(true);
    }
    setSaving(false);
    setError('');
  }, [isOpen, editingProduct]);

  async function handleSubmit(e) {
    e.preventDefault();
    const cleanName = name.trim();
    const priceNum = Number(sellingPrice);
    const stockNum = Number(totalStock);
    const thresholdNum = Number(lowStockThreshold);

    if (cleanName.length < 2) {
      setError('Enter a product name (at least 2 characters).');
      return;
    }
    if (!sellingPrice.trim() || !Number.isFinite(priceNum) || priceNum < 0) {
      setError('Enter a valid selling price (0 or greater).');
      return;
    }
    if (!totalStock.trim() || !Number.isFinite(stockNum) || stockNum < 0) {
      setError('Total stock must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(thresholdNum) || thresholdNum < 0) {
      setError('Low-stock threshold must be 0 or greater.');
      return;
    }

    setSaving(true);
    setError('');
    const values = {
        name: cleanName,
        category: category.trim() || 'General',
        description: description.trim(),
        sellingPrice: priceNum,
        unit: unit.trim() || 'piece',
        totalStock: stockNum,
        lowStockThreshold: thresholdNum,
        aliases,
        active,
      };
    const updates = editingProduct ? Object.fromEntries(Object.entries(values).filter(([key, value]) => {
      if (key === 'aliases') return value !== (editingProduct.aliases || []).join(', ');
      return value !== editingProduct[key];
    })) : values;
    if (editingProduct && Object.hasOwn(updates, 'totalStock')) updates.expectedTotalStock = editingProduct.totalStock;
    const result = await onSaveProduct(
      updates,
      editingProduct?.productId
    );
    setSaving(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.message || 'Could not save product.');
    }
  }

  return (
    <dialog
      ref={dlgRef}
      className="modal modal--wide"
      aria-labelledby="product-modal-title"
      onClick={(e) => {
        if (e.target === dlgRef.current) onClose();
      }}
    >
      <form className="modal-card" onSubmit={handleSubmit} noValidate>
        <div className="modal-head">
          <h2 id="product-modal-title">
            {editingProduct ? t('editProductModalTitle', { name: editingProduct.name }) : t('addProductModalTitle')}
          </h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label={t('close')}>
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="prd-name">
                {t('productNameLabel')}
              </label>
              <input
                id="prd-name"
                type="text"
                placeholder="e.g. Aashirvaad Atta"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prd-category">
                {t('categoryLabel')}
              </label>
              <input
                id="prd-category"
                type="text"
                placeholder="e.g. Grains & Flour, Dairy, Oil"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="prd-price">
                {t('sellingPriceLabel')}
              </label>
              <input
                id="prd-price"
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 52"
                value={sellingPrice}
                onChange={(e) => setSellingPrice(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prd-unit">
                {t('unitLabel')}
              </label>
              <input
                id="prd-unit"
                type="text"
                list="prd-unit-options"
                placeholder="e.g. 1kg, 5kg, 500ml, 1 packet"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                required
              />
              <datalist id="prd-unit-options">
                {UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="prd-stock">
                {t('totalStockLabel', { unit })}
              </label>
              <input
                id="prd-stock"
                type="number"
                min="0"
                step="0.001"
                value={totalStock}
                onChange={(e) => setTotalStock(e.target.value)}
                required
              />
              {editingProduct && editingProduct.reservedStock > 0 && (
                <span className="inv-hint num">
                  {t('reservedMinHint', { qty: editingProduct.reservedStock, unit })}
                </span>
              )}
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prd-threshold">
                {t('lowStockThresholdLabel', { unit })}
              </label>
              <input
                id="prd-threshold"
                type="number"
                min="0"
                step="0.001"
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="prd-desc">
              {t('descriptionLabel')}
            </label>
            <input
              id="prd-desc"
              type="text"
              placeholder="e.g. Whole wheat chakki atta"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="prd-aliases">
              {t('aliasesLabel')}
            </label>
            <input
              id="prd-aliases"
              type="text"
              placeholder="e.g. aata, wheat flour, gehu atta"
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
            />
          </div>

          <label className="inv-check-row">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
            />
            <span>{t('productActiveToggle')}</span>
          </label>

          <p className="form-error" role="alert">
            {error}
          </p>
        </div>

        <div className="modal-foot">
          {editingProduct && <button className="link-btn inv-delete-btn" type="button" disabled={saving || editingProduct.reservedStock > 0} onClick={async () => {
            if (!window.confirm(`Delete ${editingProduct.name} from inventory?`)) return;
            setSaving(true);
            const result = await onDeleteProduct(editingProduct.productId);
            setSaving(false);
            if (result.ok) onClose(); else setError(result.message || 'Could not delete product.');
          }}>{t('delete')}</button>}
          <button className="btn btn--secondary" type="button" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn btn--primary" type="submit" disabled={saving}>
            {saving ? t('saving') : editingProduct ? t('saveChanges') : t('addProductSubmit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function InventoryView({
  products,
  summary,
  categories,
  searchQuery,
  loading,
  busyId,
  onRefresh,
  onSaveProduct,
  onAdjustStock,
  onToggleProduct,
  onDeleteProduct,
}) {
  const { t } = useI18n();
  const [statusFilter, setStatusFilter] = useState('all');
  const statusLabels = {
    all: t('filterAll'),
    active: t('filterActive'),
    low_stock: t('filterLowStock'),
    out_of_stock: t('filterOutOfStock'),
    inactive: t('filterInactive'),
  };
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [productSearch, setProductSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [received, setReceived] = useState({});

  const q = (productSearch || searchQuery).trim().toLowerCase();
  const filtered = products.filter((p) => {
    if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
    if (statusFilter === 'active' && !p.active) return false;
    if (statusFilter === 'inactive' && p.active) return false;
    if (statusFilter === 'low_stock' && !p.isLowStock) return false;
    if (statusFilter === 'out_of_stock' && !(p.active && p.isOutOfStock)) return false;
    if (q) {
      const hay = `${p.name} ${p.category} ${p.description} ${p.unit} ${(p.aliases || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    const rank = (p) => !p.active ? 3 : p.isOutOfStock ? 0 : p.isLowStock ? 1 : 2;
    return rank(a) - rank(b) || a.name.localeCompare(b.name);
  });

  function openCreate() {
    setEditingProduct(null);
    setModalOpen(true);
  }

  function openEdit(product) {
    setEditingProduct(product);
    setModalOpen(true);
  }

  async function receiveStock(product) {
    const amount = Number(received[product.productId]);
    if (!Number.isFinite(amount) || amount <= 0) return;
    const result = await onAdjustStock(product.productId, amount);
    if (result.ok) setReceived((current) => ({ ...current, [product.productId]: '' }));
  }

  return (
    <section className="view-pane" aria-label={t('inventoryAria')}>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('inventoryTitle')}</h1>
          <p className="page-sub">{t('inventorySubtitle')}</p>
        </div>
        <div className="orders-head-actions">
          <button className="btn btn--secondary btn--sm" type="button" onClick={onRefresh}>
            {t('refresh')}
          </button>
          <button className="btn btn--primary btn--sm" type="button" onClick={openCreate}>
            {t('addProductBtn')}
          </button>
        </div>
      </div>

      <div className="orders-toolbar">
        <div className="seg-group orders-seg-group" role="group" aria-label={t('inventoryAria')}>
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              className="seg-btn"
              type="button"
              aria-pressed={String(statusFilter === f.id)}
              onClick={() => setStatusFilter(f.id)}
            >
              {statusLabels[f.id] || f.label}
            </button>
          ))}
        </div>

        <div className="inv-toolbar-controls">
        <label className="sr-only" htmlFor="inventory-search">{t('searchCustomersPlaceholder')}</label>
        <input id="inventory-search" className="inv-search" type="search" placeholder={t('colProduct')} value={productSearch} onChange={(e) => setProductSearch(e.target.value)} />
        <div className="inv-category-wrap">
          <label className="sr-only" htmlFor="inv-category-filter">
            {t('categoryLabel')}
          </label>
          <select
            id="inv-category-filter"
            className="inv-category-select"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">{t('allCategories')}</option>
            {(categories || []).map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>
        </div>
      </div>

      <div className="card">
        {loading ? (
          <div className="empty-box">
            <p>{t('loadingInventory')}</p>
          </div>
        ) : filtered.length > 0 ? (
          <div className="table-wrap">
            <table className="tx-table inv-table">
              <thead>
                <tr>
                  <th scope="col">{t('colProduct')}</th>
                  <th scope="col">{t('colPriceUnit')}</th>
                  <th scope="col">{t('colAvailable')}</th>
                  <th scope="col">{t('colSold')}</th>
                  <th scope="col">{t('colStatus')}</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const totalSoldRows = p.soldTotal?.length ? p.soldTotal : (p.soldToday || []);
                  const todaySoldRows = p.soldToday || [];
                  const statusClass = !p.active
                    ? 'inv-badge--inactive'
                    : p.isOutOfStock
                    ? 'inv-badge--out'
                    : p.isLowStock
                    ? 'inv-badge--low'
                    : 'inv-badge--ok';
                  const statusText = !p.active
                    ? t('invStatusUnavailable')
                    : p.isOutOfStock
                    ? t('invStatusOut')
                    : p.isLowStock
                    ? t('invStatusLow')
                    : t('invStatusOk');

                  return (
                    <tr key={p.productId}>
                      <td data-label={t('colProduct')}>
                        <button type="button" className="link-btn inv-product-link" onClick={() => openEdit(p)}>{p.name}</button>
                      </td>
                      <td data-label={t('colPriceUnit')} className="num"><strong>{pricePerWeight(p)}</strong></td>
                      <td data-label={t('colAvailable')} className="num">
                        <div className={`inv-available ${p.isOutOfStock ? 'inv-available--out' : p.isLowStock ? 'inv-available--low' : ''}`}>{fmtStock(p.availableStock, p.unit)}</div>
                        {p.reservedStock > 0 && (
                          <div className="inv-stock-caption num">
                            {t('reservedStockCaption', { qty: fmtStock(p.reservedStock, p.unit) })}
                          </div>
                        )}
                        <div className="inv-receive-stock">
                          <input aria-label={`Receive ${p.name} stock`} type="number" min="0.001" step="0.001" placeholder="Receive" value={received[p.productId] || ''} onChange={(event) => setReceived((current) => ({ ...current, [p.productId]: event.target.value }))} />
                          <button type="button" className="link-btn" disabled={busyId === p.productId} onClick={() => receiveStock(p)}>+ Stock</button>
                        </div>
                      </td>
                      <td data-label={t('colSold')} className="num">
                        {totalSoldRows.length > 0 ? (
                          <>
                            {totalSoldRows.map((row, i) => (
                              <div key={i}>{fmtStock(row.quantity, row.unit || p.unit)}</div>
                            ))}
                            <div className="inv-stock-caption num">
                              {t('soldTodayCaption', {
                                qty: todaySoldRows.length > 0
                                  ? todaySoldRows.map((row) => fmtStock(row.quantity, row.unit || p.unit)).join(', ')
                                  : '0',
                              })}
                            </div>
                          </>
                        ) : (
                          '0'
                        )}
                      </td>
                      <td data-label={t('colStatus')}>
                        <span className={`inv-badge ${statusClass}`}>{statusText}</span>
                      </td>
                      <td data-label="Actions"><button type="button" className="btn btn--secondary btn--sm" onClick={() => openEdit(p)}>Edit product / price</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-box">
            <p>
              {q ? t('noProductsSearch') : t('noProductsFound')} {t('addFirstProductHint')}
            </p>
            <button className="btn btn--primary btn--sm" type="button" onClick={openCreate}>
              {t('addProductBtn')}
            </button>
          </div>
        )}
      </div>

      <ProductFormModal
        isOpen={modalOpen}
        editingProduct={editingProduct}
        onClose={() => setModalOpen(false)}
        onSaveProduct={onSaveProduct}
        onDeleteProduct={onDeleteProduct}
      />
    </section>
  );
}
