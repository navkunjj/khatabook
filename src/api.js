const API_ROOT = '/api';

async function request(path, options = {}) {
  const { headers, ...rest } = options;
  const response = await fetch(`${API_ROOT}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(payload.message || 'Could not save your changes.');
    err.status = response.status;
    if (payload.code) err.code = payload.code;
    if (payload.order) err.order = payload.order;
    throw err;
  }
  return payload;
}

export const khataApi = {
  getDashboard: () => request('/dashboard'),
  createCustomer: (customer) => request('/customers', { method: 'POST', body: JSON.stringify(customer) }),
  addEntry: (customerId, entry) =>
    request(`/customers/${customerId}/entries`, { method: 'POST', body: JSON.stringify(entry) }),
  previewTelegramReminder: (customerId) => request(`/customers/${encodeURIComponent(customerId)}/telegram-reminder-preview`),
  sendTelegramReminder: (customerId, message) =>
    request(`/customers/${encodeURIComponent(customerId)}/telegram-reminder`, {
      method: 'POST', body: JSON.stringify({ message }),
    }),
  updateShop: (shop) => request('/shop', { method: 'PUT', body: JSON.stringify(shop) }),
};

export const memoryApi = {
  getSession: () => request('/memory/session'),
  getContext: (purpose) => request(`/memory/context/${encodeURIComponent(purpose)}`),
  save: (text, category = 'preference') =>
    request('/memory', { method: 'POST', body: JSON.stringify({ text, category }) }),
  assist: (question) =>
    request('/memory/assist', { method: 'POST', body: JSON.stringify({ question }) }),
  remove: (id) => request(`/memory/${id}`, { method: 'DELETE' }),
};

export const ordersApi = {
  list: ({ status = 'all', q = '', includeUnconfirmed = true } = {}) => {
    const params = new URLSearchParams();
    if (includeUnconfirmed) params.set('includeUnconfirmed', 'true');
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    const qs = params.toString();
    return request(`/orders${qs ? `?${qs}` : ''}`);
  },
  get: (orderId) => request(`/orders/${encodeURIComponent(orderId)}`),
  create: (order, idempotencyKey) =>
    request('/orders', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify(order),
    }),
  accept: (orderId, note = '') =>
    request(`/orders/${encodeURIComponent(orderId)}/accept`, {
      method: 'PATCH',
      body: JSON.stringify({ note }),
    }),
  reject: (orderId, note = '') =>
    request(`/orders/${encodeURIComponent(orderId)}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ note }),
    }),
  complete: (orderId, details = {}) =>
    request(`/orders/${encodeURIComponent(orderId)}/complete`, {
      method: 'PATCH',
      body: JSON.stringify(details),
    }),
  updatePayment: (orderId, details) =>
    request(`/orders/${encodeURIComponent(orderId)}/payment`, {
      method: 'PATCH',
      body: JSON.stringify(details),
    }),
  cancel: (orderId, note = '') =>
    request(`/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'PATCH',
      body: JSON.stringify({ note }),
    }),
};

export const productsApi = {
  list: ({ category = 'all', status = 'all', q = '' } = {}) => {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    const qs = params.toString();
    return request(`/products${qs ? `?${qs}` : ''}`);
  },
  summary: () => request('/products/summary'),
  create: (product) =>
    request('/products', { method: 'POST', body: JSON.stringify(product) }),
  update: (productId, updates) =>
    request(`/products/${encodeURIComponent(productId)}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    }),
  adjustStock: (productId, payload) =>
    request(`/products/${encodeURIComponent(productId)}/stock`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  toggle: (productId, active) =>
    request(`/products/${encodeURIComponent(productId)}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    }),
  remove: (productId) =>
    request(`/products/${encodeURIComponent(productId)}`, { method: 'DELETE' }),
};

export const productDemandApi = {
  dismiss: (productName) => request('/product-demand', {
    method: 'DELETE', body: JSON.stringify({ productName }),
  }),
};
