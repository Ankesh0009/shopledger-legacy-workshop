# ShopLedger

## Technology stack

- Node.js with CommonJS JavaScript. npm manages dependencies and scripts.
- Express (`^4.17.1`) serves the UI and API. `body-parser` (`^1.19.0`) parses JSON request bodies. These are the ranges declared in `package.json`.
- The browser UI uses plain HTML, CSS, JavaScript, and `XMLHttpRequest`.
- Persistence uses `data/db.json` via synchronous Node.js filesystem calls.

## Module map

- `server.js` serves `public/`, mounts the API routers under `/api`, and serves printable order invoices. `config.js` holds server, shop, inventory, GST, and coupon settings.
- `public/` contains the checkout UI, order register, Khata ledger, and inventory and GST audit views.
- `routes/products.js` serves the catalog and coupons. `routes/orders.js` lists, retrieves, creates, and cancels orders. `routes/customers.js` lists customers and records Khata settlements. `routes/reports.js` handles pricing previews, dashboard and GST reports, and data export.
- `lib/orders.js`, `lib/inventory.js`, and `lib/ledger.js` handle order records, stock, and Khata balances.
- `lib/pricing.js`, `lib/coupons.js`, and `lib/tax.js` calculate checkout totals. `lib/invoice.js` calculates and renders printable invoices. `lib/reports.js` builds dashboard figures and reconciles invoices with order records.
- `lib/dates.js` provides date helpers. `lib/store.js` loads and saves `data/db.json` and manages audit entries.

## Available commands

Run these from the repository root.

| Command | Current behavior |
| --- | --- |
| `npm start` or `node server.js` | Starts the server on port 3000 unless `PORT` is set. |
| `npm test` | Runs the placeholder script, prints `Error: no test specified`, and exits with code 1. |

## Mandatory rules

- Write characterization tests before changing behaviour.
- Change only the modules related to the selected ticket.
- Tests must never touch `data/db.json`.
- Do not add new dependencies.
