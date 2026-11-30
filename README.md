# MiniOffice

A lightweight back-office application for small businesses.

## Problem

Small businesses often track students or customers, invoices, payments, bills and cash flow across spreadsheets and paper notes. MiniOffice keeps these in one simple browser-based application, with no server required.

## Features

- Students/Customers management
- Multi-branch support
- Invoice generation
- Payment tracking
- Bills and recurring expenses
- Cash-flow forecasting
- Payment reminders
- CSV/XLSX/PDF import
- Dashboard
- Browser-based authentication

## Technology Stack

- React
- Vite
- JavaScript
- CSS
- Browser localStorage for data persistence

## Local Setup

Requirements: Node.js and npm.

```bash
npm ci
npm run dev
```

## Production Build

```bash
npm run build
```

The output is written to `dist/`.

## Tests

Cash-flow regression test:

```bash
node tests/cashflow-regression.mjs
```

## Netlify Deployment

The repository includes `netlify.toml` and `public/_redirects` (single-page-app rewrite to `index.html`).

- Build command: `npm run build`
- Publish directory: `dist`

## Known Limitations

- Browser-local storage only; there is no cloud synchronization. Data lives in the browser that created it.
- Client-side authentication is not production-grade security.
- Cash forecasts are estimates, not verified bank balances.
- Manual invoices may overlap with projected monthly fees.
- PDF import handles text-based PDFs only; there is no OCR.
