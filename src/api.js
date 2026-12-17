const API_ROOT = '/api';

async function request(path, options = {}) {
  const { headers, ...rest } = options;
  const response = await fetch(`${API_ROOT}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || 'Could not save your changes.');
  return payload;
}

export const khataApi = {
  getDashboard: () => request('/dashboard'),
  createCustomer: (customer) => request('/customers', { method: 'POST', body: JSON.stringify(customer) }),
  addEntry: (customerId, entry) =>
    request(`/customers/${customerId}/entries`, { method: 'POST', body: JSON.stringify(entry) }),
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
  list: ({ status = 'all', q = '' } = {}) => {
    const params = new URLSearchParams();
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
  complete: (orderId, note = '') =>
    request(`/orders/${encodeURIComponent(orderId)}/complete`, {
      method: 'PATCH',
      body: JSON.stringify({ note }),
    }),
};
