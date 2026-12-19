import test from 'node:test';
import assert from 'node:assert/strict';
import { Product } from '../server/models/Product.js';
import { updateProduct } from '../server/services/inventory.js';

test('price updates leave stock untouched and stale stock edits are rejected', async () => {
  const originalFind = Product.findOne;
  const originalUpdate = Product.findOneAndUpdate;
  const product = { productId: 'p-test', shopKey: 'primary', name: 'Rice', normalizedName: 'rice', unit: 'kg', sellingPrice: 50, totalStock: 12, reservedStock: 2, active: true };
  try {
    Product.findOne = async () => ({ ...product });
    Product.findOneAndUpdate = (filter, update) => ({ lean: async () => {
      if (filter.totalStock !== undefined && filter.totalStock !== product.totalStock) return null;
      Object.assign(product, update.$set);
      return { ...product };
    } });
    await updateProduct('p-test', { sellingPrice: 65 });
    assert.equal(product.sellingPrice, 65);
    assert.equal(product.totalStock, 12);
    await assert.rejects(updateProduct('p-test', { totalStock: 20, expectedTotalStock: 10 }), (error) => error.statusCode === 409);
    assert.equal(product.totalStock, 12);
    await updateProduct('p-test', { totalStock: 20, expectedTotalStock: 12 });
    assert.equal(product.totalStock, 20);
  } finally {
    Product.findOne = originalFind;
    Product.findOneAndUpdate = originalUpdate;
  }
});
