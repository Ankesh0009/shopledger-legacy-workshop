'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');
const store = require('../lib/store');
const orderRouter = require('../routes/orders');

test('checkout allocates SAVE10 across HSN slabs before calculating GST', () => {
  const items = [
    { id: 1, name: 'Rice', hsn: '1006', price: 150, qty: 2 },
    { id: 2, name: 'Ghee', hsn: '0405', price: 200, qty: 1 }
  ];

  const { lines, ...totals } = pricing.computeTotals(items, 'SAVE10');

  assert.deepEqual(totals, {
    subtotal: 500, discount: 50, taxable: 450, tax: 35.10,
    cgst: 17.55, sgst: 17.55, total: 485.10
  });
  assert.deepEqual(lines, [
    { id: 1, name: 'Rice', hsn: '1006', gstPercent: 5, gross: 300, discount: 30, taxable: 270, tax: 13.50, net: 283.50 },
    { id: 2, name: 'Ghee', hsn: '0405', gstPercent: 12, gross: 200, discount: 20, taxable: 180, tax: 21.60, net: 201.60 }
  ]);
});

test('a newly placed order invoices the billed total and per-line GST', async (t) => {
  const db = {
    products: [
      { id: 1, name: 'Rice', hsn: '1006', price: 150, stock: 10, gstRate: 5 },
      { id: 2, name: 'Ghee', hsn: '0405', price: 200, stock: 10, gstRate: 12 }
    ],
    orders: [],
    nextOrderId: 1
  };
  t.mock.method(store, 'read', () => db);
  const write = t.mock.method(store, 'write', () => {});

  // Invoke the router directly so the request stays in process.
  const { status, order } = await new Promise((resolve, reject) => {
    const req = {
      method: 'POST',
      url: '/orders',
      body: { items: [{ id: 1, qty: 2 }, { id: 2, qty: 1 }], coupon: 'SAVE10' }
    };
    const res = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(order) {
        resolve({ status: this.statusCode, order });
      }
    };
    orderRouter(req, res, (error) => reject(error || new Error('Order route did not respond')));
  });

  assert.equal(status, 201);
  assert.equal(write.mock.callCount(), 1);
  assert.strictEqual(db.orders[0], order);
  assert.deepEqual(order.items.map(({ hsn, gstRate }) => [hsn, gstRate]), [
    ['1006', undefined], ['0405', undefined]
  ]);
  assert.equal(order.subtotal, 500);
  assert.equal(order.discount, 50);
  assert.equal(order.tax, 35.10);
  assert.equal(order.total, 485.10);

  const { rows, ...figures } = invoice.computeInvoiceFigures(order);
  assert.deepEqual(figures, { subtotal: 500, discount: 50, tax: 35.10, cgst: 17.55, sgst: 17.55, total: 485.10 });
  assert.deepEqual(rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]), [[5, 13.50], [12, 21.60]]);

  const html = invoice.render(order);
  assert.match(html, /<td>CGST \+ SGST \(Total GST\)<\/td><td class="r">₹35\.10<\/td>/);
  assert.match(html, /<td>Invoice Total<\/td><td class="r">₹485\.10<\/td>/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  assert.equal(reports.getGstReconciliation(db).mismatchCount, 0);
});

test('an invoice with a stored percentage rate and no coupon can match the billed amounts', () => {
  const items = [{ name: 'Rice', hsn: '1006', price: 101, qty: 1, gstRate: 5 }];
  const { subtotal, discount, tax, total } = pricing.computeTotals(items, '');
  const order = { id: 1, items, subtotal, discount, tax, total };
  const { rows, ...figures } = invoice.computeInvoiceFigures(order);

  assert.deepEqual(figures, { subtotal: 101, discount: 0, tax: 5.05, cgst: 2.53, sgst: 2.52, total: 106.05 });
  assert.equal(rows[0].gstPercent, 5);
  assert.equal(rows[0].lineTax, 5.05);
  assert.equal(total, 106.05);
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('an order billed at the legacy flat rate retains its recorded GST and total', () => {
  const order = {
    id: 1,
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    subtotal: 100,
    discount: 0,
    tax: 18,
    total: 118
  };
  const { rows, ...figures } = invoice.computeInvoiceFigures(order);

  assert.deepEqual(figures, { subtotal: 100, discount: 0, tax: 18, cgst: 9, sgst: 9, total: 118 });
  assert.equal(rows[0].gstPercent, 18);
  assert.equal(rows[0].lineTax, 18);
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
  assert.equal(reports.getGstReconciliation({ orders: [order] }).mismatchCount, 0);
});

test('a legacy flat-rate invoice preserves GST rounded once for the whole order', () => {
  const order = {
    items: [
      { name: 'Rice', hsn: '1006', price: 100.03, qty: 1 },
      { name: 'Dal', hsn: '0713', price: 100.03, qty: 1 }
    ],
    subtotal: 200.06,
    discount: 0,
    tax: 36.01,
    total: 236.07
  };
  const { rows, tax, total } = invoice.computeInvoiceFigures(order);

  assert.deepEqual([tax, total], [36.01, 236.07]);
  assert.deepEqual(rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]), [[18, 18.01], [18, 18]]);
});

test('a legacy flat-rate invoice preserves an uncapped SAVE10 discount', () => {
  const order = {
    items: [{ name: 'Rice', hsn: '1006', price: 2000, qty: 1 }],
    coupon: 'SAVE10',
    subtotal: 2000,
    discount: 200,
    tax: 324,
    total: 2124
  };
  const { rows, discount, tax, total } = invoice.computeInvoiceFigures(order);

  assert.deepEqual([discount, tax, total], [200, 324, 2124]);
  assert.deepEqual(rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]), [[18, 324]]);
});

test('invoice honors the SAVE10 cap and uses the discounted taxable amount', () => {
  const items = [{ name: 'Rice', hsn: '1006', price: 2000, qty: 1, gstRate: 5 }];
  const billed = pricing.computeTotals(items, 'SAVE10');
  const printed = invoice.computeInvoiceFigures({ items, coupon: 'SAVE10' });

  assert.deepEqual([billed.discount, billed.tax, billed.total], [150, 92.50, 1942.50]);
  assert.deepEqual([printed.discount, printed.tax, printed.total], [150, 92.50, 1942.50]);
});

test('invoice deducts FLAT50 before calculating GST', () => {
  const items = [{ name: 'Rice', hsn: '1006', price: 300, qty: 1, gstRate: 5 }];
  const billed = pricing.computeTotals(items, 'FLAT50');
  const printed = invoice.computeInvoiceFigures({ items, coupon: 'FLAT50' });

  assert.deepEqual([billed.discount, billed.tax, billed.total], [50, 12.50, 262.50]);
  assert.deepEqual([printed.discount, printed.tax, printed.total], [50, 12.50, 262.50]);
});

test('invoice GST and its CGST and SGST split use the rounded line taxes', () => {
  const items = [
    { name: 'Rice', price: 0.10, qty: 1, gstRate: 5 },
    { name: 'Dal', price: 0.10, qty: 1, gstRate: 5 }
  ];
  const billed = pricing.computeTotals(items, '');
  const printed = invoice.computeInvoiceFigures({ items });

  assert.deepEqual(printed.rows.map(({ lineTax }) => lineTax), [0.01, 0.01]);
  assert.deepEqual([billed.tax, billed.cgst, billed.sgst, billed.total], [0.02, 0.01, 0.01, 0.22]);
  assert.deepEqual([printed.tax, printed.cgst, printed.sgst, printed.total], [0.02, 0.01, 0.01, 0.22]);
});

test('CURRENT BEHAVIOUR: reconciliation flags tax-only differences while the invoice shows no warning', () => {
  const order = {
    id: 1,
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    subtotal: 100,
    discount: 0,
    tax: 19,
    total: 119
  };
  const taxOnly = { ...order, id: 2, total: 105 };
  const cancelled = { ...order, id: 3, status: 'cancelled' };
  const matching = { ...taxOnly, id: 4, tax: 5 };

  const { rows, ...summary } = reports.getGstReconciliation({ orders: [order, taxOnly, cancelled, matching] });

  assert.deepEqual(summary, { totalChecked: 3, mismatchCount: 2, totalDelta: 14 });
  assert.deepEqual(rows.map(({ orderId, ledgerTax, invoiceTax, delta, matched }) => (
    { orderId, ledgerTax, invoiceTax, delta, matched }
  )), [
    { orderId: 1, ledgerTax: 19, invoiceTax: 5, delta: -14, matched: false },
    { orderId: 2, ledgerTax: 19, invoiceTax: 5, delta: 0, matched: false },
    { orderId: 4, ledgerTax: 5, invoiceTax: 5, delta: 0, matched: true }
  ]);
  assert.doesNotMatch(invoice.render(taxOnly), /Accountant Reconciliation Notice/);
});
