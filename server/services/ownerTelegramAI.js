import { createLlmProvider } from './llmProvider.js';

const schema = { type: 'object', required: ['kind', 'customerName', 'amount', 'paymentMethod'], properties: {
  kind: { type: 'string', enum: ['summary', 'sales', 'customers', 'customer_details', 'balance', 'add_credit', 'receive_payment', 'unsupported'] },
  customerName: { type: 'string' },
  amount: { type: 'string' }, paymentMethod: { type: 'string', enum: ['cash', 'upi', 'unknown'] },
} };

export async function interpretOwnerQuestion(text, provider = createLlmProvider()) {
  if (provider.isConfigured?.() === false || typeof text !== 'string' || text.length > 300) return { kind: 'unsupported' };
  try {
    const raw = await provider.generateJson({
      systemPrompt: 'Classify a shop owner message. Return only JSON. summary is shop status, sales is today sales, customers is customer count, customer_details is a named customer details query, balance is a named customer balance query. add_credit means explicitly add udhaar, receive_payment means explicitly record payment. Extract exact customer name and numeric rupee amount from the message; use empty strings when absent, paymentMethod cash, upi or unknown. Never invent details. For edits, deletions, multiple actions or ambiguous requests use unsupported.',
      userPrompt: JSON.stringify({ question: text }), responseSchema: schema,
    });
    const result = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!['summary', 'sales', 'customers', 'customer_details', 'balance', 'add_credit', 'receive_payment'].includes(result?.kind)) return { kind: 'unsupported' };
    if (['customer_details', 'balance', 'add_credit', 'receive_payment'].includes(result.kind)) {
      const name = typeof result.customerName === 'string' ? result.customerName.trim() : '';
      if (!name || name.length > 90 || !text.toLocaleLowerCase().includes(name.toLocaleLowerCase())) return { kind: 'unsupported' };
      if (['add_credit', 'receive_payment'].includes(result.kind)) {
        const amounts = text.match(/\d+(?:\.\d+)?/g) || [];
        if (amounts.length !== 1 || amounts[0] !== result.amount || !/^\d+(?:\.\d{1,2})?$/.test(result.amount) ||
            /\b(?:delete|remove|edit|change|cancel|delete|aur|also|and then)\b/iu.test(text)) return { kind: 'unsupported' };
        const amountPaise = Math.round(Number(result.amount) * 100);
        if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > 10000000 || !['cash', 'upi', 'unknown'].includes(result.paymentMethod)) return { kind: 'unsupported' };
        return { kind: result.kind, customerName: name, amountPaise, paymentMethod: result.paymentMethod };
      }
      return { kind: result.kind, customerName: name };
    }
    return { kind: result.kind };
  } catch { return { kind: 'unsupported' }; }
}
