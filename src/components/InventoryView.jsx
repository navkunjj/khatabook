import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';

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

function ProductFormModal({ isOpen, editingProduct, onClose, onSaveProduct }) {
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
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setError('Enter a valid selling price (0 or greater).');
      return;
    }
    if (!Number.isFinite(stockNum) || stockNum < 0) {
      setError('Total stock must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(thresholdNum) || thresholdNum < 0) {
      setError('Low-stock threshold must be 0 or greater.');
      return;
    }

    setSaving(true);
    setError('');
    const result = await onSaveProduct(
      {
        name: cleanName,
        category: category.trim() || 'General',
        description: description.trim(),
        sellingPrice: priceNum,
        unit: unit.trim() || 'piece',
        totalStock: stockNum,
        lowStockThreshold: thresholdNum,
        aliases,
        active,
      },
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
            {editingProduct ? `Edit ${editingProduct.name}` : 'Add Product'}
          </h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="prd-name">
                Product name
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
                Category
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
                Selling price (₹ per unit)
              </label>
              <input
                id="prd-price"
                type="number"
                min="0"
                step="0.5"
                placeholder="e.g. 52"
                value={sellingPrice}
                onChange={(e) => setSellingPrice(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prd-unit">
                Measurement unit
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
                Total stock ({unit})
              </label>
              <input
                id="prd-stock"
                type="number"
                min="0"
                step="0.5"
                value={totalStock}
                onChange={(e) => setTotalStock(e.target.value)}
                required
              />
              {editingProduct && editingProduct.reservedStock > 0 && (
                <span className="inv-hint num">
                  Reserved: {editingProduct.reservedStock} {unit} (minimum allowed total)
                </span>
              )}
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prd-threshold">
                Low-stock threshold ({unit})
              </label>
              <input
                id="prd-threshold"
                type="number"
                min="0"
                step="0.5"
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="prd-desc">
              Description (optional)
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
              Search keywords / Hindi-Hinglish aliases (optional, comma-separated)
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
            <span>Available for customer orders (Active)</span>
          </label>

          <p className="form-error" role="alert">
            {error}
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn btn--secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : editingProduct ? 'Save Changes' : 'Add Product'}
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
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);

  const q = searchQuery.trim().toLowerCase();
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
  });

  function openCreate() {
    setEditingProduct(null);
    setModalOpen(true);
  }

  function openEdit(product) {
    setEditingProduct(product);
    setModalOpen(true);
  }

  const lowCount = summary?.lowStockCount || 0;
  const outCount = summary?.outOfStockCount || 0;
  const recent = summary?.recentlyUpdatedProducts?.[0];

  return (
    <section className="view-pane" aria-label="Inventory and products">
      <div className="page-head">
        <div>
          <h1 className="page-title">Inventory &amp; Products</h1>
          <p className="page-sub">
            Manage selling prices, stock units, and availability for Telegram order quotations
          </p>
        </div>
        <div className="orders-head-actions">
          <button className="btn btn--secondary btn--sm" type="button" onClick={onRefresh}>
            Refresh
          </button>
          <button className="btn btn--primary btn--sm" type="button" onClick={openCreate}>
            + Add Product
          </button>
        </div>
      </div>

      <div className="inv-summary-grid">
        <div className="summary-card">
          <div className="summary-label">Active Products</div>
          <div className="summary-val num">{summary?.totalActiveProducts ?? 0}</div>
          <div className="summary-sub">Out of {summary?.totalProducts ?? 0} listed</div>
        </div>

        <div className="summary-card">
          <div className="summary-label">Total Stock</div>
          <div className="summary-val num">{summary?.totalStock ?? 0}</div>
          <div className="summary-sub num">
            Available {summary?.totalAvailableStock ?? 0} · Reserved {summary?.totalReservedStock ?? 0}
          </div>
        </div>

        <div className="summary-card">
          <div className="summary-label">Low-Stock Products</div>
          <div className={`summary-val num ${lowCount > 0 ? 'summary-val--out' : ''}`}>
            {lowCount}
          </div>
          <div className="summary-sub">At or below threshold</div>
        </div>

        <div className="summary-card">
          <div className="summary-label">Out of Stock</div>
          <div className={`summary-val num ${outCount > 0 ? 'summary-val--out' : ''}`}>
            {outCount}
          </div>
          <div className="summary-sub">
            {recent ? `Updated: ${recent.name}` : 'No updates yet'}
          </div>
        </div>
      </div>

      {(lowCount > 0 || outCount > 0) && (
        <div className="inv-alert-banner" role="status">
          <span>
            Stock alert: {outCount} out-of-stock and {lowCount} low-stock product
            {lowCount === 1 ? '' : 's'} need restocking.
          </span>
          <button
            className="link-btn"
            type="button"
            onClick={() => setStatusFilter(outCount > 0 ? 'out_of_stock' : 'low_stock')}
          >
            View alerts
          </button>
        </div>
      )}

      <div className="orders-toolbar">
        <div className="seg-group orders-seg-group" role="group" aria-label="Filter products by status">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              className="seg-btn"
              type="button"
              aria-pressed={String(statusFilter === f.id)}
              onClick={() => setStatusFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="inv-category-wrap">
          <label className="sr-only" htmlFor="inv-category-filter">
            Filter by category
          </label>
          <select
            id="inv-category-filter"
            className="inv-category-select"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All categories</option>
            {(categories || []).map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="card">
        {loading ? (
          <div className="empty-box">
            <p>Loading inventory…</p>
          </div>
        ) : filtered.length > 0 ? (
          <div className="table-wrap">
            <table className="tx-table inv-table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">Price / Unit</th>
                  <th scope="col">Total</th>
                  <th scope="col">Reserved</th>
                  <th scope="col">Available</th>
                  <th scope="col">Threshold</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="col-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const isBusy = busyId === p.productId;
                  const statusClass = !p.active
                    ? 'inv-badge--inactive'
                    : p.isOutOfStock
                    ? 'inv-badge--out'
                    : p.isLowStock
                    ? 'inv-badge--low'
                    : 'inv-badge--ok';
                  const statusLabel = !p.active
                    ? 'Unavailable'
                    : p.isOutOfStock
                    ? 'Out of Stock'
                    : p.isLowStock
                    ? 'Low Stock'
                    : 'In Stock';

                  return (
                    <tr key={p.productId}>
                      <td data-label="Product">
                        <div className="order-cust-name">{p.name}</div>
                        <div className="order-cust-meta">
                          {p.category}
                          {p.description ? ` · ${p.description}` : ''}
                        </div>
                        <div className="order-cust-meta num">Updated {fmtDate(p.updatedAt)}</div>
                      </td>
                      <td data-label="Price / Unit" className="num">
                        <strong>{fmtPrice(p.sellingPrice)}</strong> / {p.unit}
                      </td>
                      <td data-label="Total" className="num">
                        {p.totalStock} {p.unit}
                      </td>
                      <td data-label="Reserved" className="num">
                        {p.reservedStock} {p.unit}
                      </td>
                      <td data-label="Available" className="num">
                        <strong>
                          {p.availableStock} {p.unit}
                        </strong>
                      </td>
                      <td data-label="Threshold" className="num">
                        {p.lowStockThreshold} {p.unit}
                      </td>
                      <td data-label="Status">
                        <span className={`inv-badge ${statusClass}`}>{statusLabel}</span>
                      </td>
                      <td className="col-right">
                        <div className="order-actions">
                          <button
                            className="btn btn--secondary btn--sm"
                            type="button"
                            disabled={isBusy}
                            onClick={() => onAdjustStock(p.productId, 1)}
                            title="Add 1 unit"
                          >
                            +1
                          </button>
                          <button
                            className="btn btn--secondary btn--sm"
                            type="button"
                            disabled={isBusy || p.availableStock < 1}
                            onClick={() => onAdjustStock(p.productId, -1)}
                            title="Remove 1 unit"
                          >
                            -1
                          </button>
                          <button
                            className="link-btn"
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEdit(p)}
                          >
                            Edit
                          </button>
                          <button
                            className="link-btn"
                            type="button"
                            disabled={isBusy}
                            onClick={() => onToggleProduct(p.productId, !p.active)}
                          >
                            {p.active ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            className="link-btn inv-delete-btn"
                            type="button"
                            disabled={isBusy || p.reservedStock > 0}
                            title={
                              p.reservedStock > 0
                                ? 'Cannot delete while stock is reserved'
                                : 'Delete product'
                            }
                            onClick={() => onDeleteProduct(p.productId)}
                          >
                            Delete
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
              No products found{q ? ' matching your search' : ''}. Add your first product to enable
              live Telegram quotations.
            </p>
            <button className="btn btn--primary btn--sm" type="button" onClick={openCreate}>
              + Add Product
            </button>
          </div>
        )}
      </div>

      <ProductFormModal
        isOpen={modalOpen}
        editingProduct={editingProduct}
        onClose={() => setModalOpen(false)}
        onSaveProduct={onSaveProduct}
      />
    </section>
  );
}
