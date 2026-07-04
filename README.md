# Digital Library Management System

A full-stack web application for cataloging, issuing, and returning books online — with QR-code checkout,
e-book downloads and purchases, automated fine calculation, overdue email notifications, payment gateways
(Stripe & Razorpay), multi-branch inventory, reading lists, a recommendation engine, an analytics dashboard,
CSV bulk import with ISBN auto-fetch, and role-based access for members, librarians, and admins.

## Feature checklist (everything from the project brief)

**Objectives**
- [x] Digital platform for cataloging, issuing, and returning books online
- [x] Members can search the catalog, reserve books, and track borrowing history
- [x] Librarians get tools to manage inventory, members, and fine collection

**Deliverables**
- [x] Fully functional Digital Library Management System
- [x] Book catalog with advanced search and filter (title, author, ISBN, genre, branch)
- [x] Member registration, login, and borrowing history
- [x] Issue, return, and reservation management for librarians
- [x] Fine calculation and payment tracking for overdue books

**Requirements**
- [x] HTML — structures the catalog, member portal, and admin interface (`public/*.html`)
- [x] CSS — scholarly, parchment-and-brass visual theme (`public/css/style.css`)
- [x] JavaScript — search, availability checks, and all dynamic UI (`public/js/*.js`)
- [x] Backend — manages inventory, members, and loan transactions (`server/`, Node.js + Express)
- [x] Database — stores books, members, loans, reservations, and fines (SQLite via `node:sqlite`)

**Advanced features**
- [x] QR Code Integration — every book gets a generated QR code; scanning it opens that exact book (`/scan.html`)
- [x] E-Book Support — members download free e-books, or buy priced ones (gated behind purchase)
- [x] Recommendation Engine — suggests books from borrowing history (genre/author affinity)
- [x] Overdue Notifications — automated daily email job for due-soon and overdue loans
- [x] Multi-Branch Support — physical copies tracked per branch, availability shown per branch
- [x] Reading Lists — members create lists and share public read-only links
- [x] Analytics Dashboard — most borrowed books, active members, inventory, revenue, charts
- [x] Bulk Import — CSV upload with automatic ISBN metadata lookup (Open Library API)
- [x] Mobile Responsiveness — responsive layout down to phone widths
- [x] Role Management — member / librarian / admin, enforced server-side on every route
- [x] Payment Gateway — Stripe and Razorpay, for fines, membership fees, and e-book purchases
- [x] E-Book Purchase — buy titles not available for physical borrowing
- [x] Auto Fine Deduction — daily job charges a member's saved card after the grace period

## Requirements

- **Node.js 22.5 or newer** (the app uses Node's built-in `node:sqlite` module, so there is
  **no native compilation step** — no Python, no build tools, no prebuilt-binary headaches).
- Optional, for real (non-simulated) integrations: Stripe and/or Razorpay test accounts, and SMTP
  credentials for email. The app runs and demonstrates every feature without any of these — see
  "Running without real API keys" below.

## Setup

```bash
npm install
cp .env.example .env      # edit values as described below
npm run seed               # creates demo branches, accounts, and books
npm start                  # http://localhost:4000
```

Demo accounts (password `password123` for all):

| Role      | Email                     |
|-----------|---------------------------|
| Admin     | admin@library.local       |
| Librarian | librarian@library.local   |
| Member    | member@library.local      |

## Running without real API keys

Every feature works out of the box in a fully demonstrable way, even with an untouched `.env`:

- **Payments (Stripe/Razorpay):** if no keys are set, the payment modal explains this clearly instead of
  failing. Add test-mode keys from your Stripe/Razorpay dashboard to `.env` to try real (test) payments —
  Stripe's test card is `4242 4242 4242 4242` with any future expiry/CVC.
- **Overdue emails:** if no SMTP credentials are set, the app automatically creates a free
  [Ethereal](https://ethereal.email) test inbox and logs a preview link to the server console for every
  email it "sends" — so the whole notification pipeline (cron → detect → email → log) runs for real.
- **ISBN auto-fetch (bulk import):** uses the free, keyless Open Library API. If a lookup fails (offline, or
  an unrecognized ISBN) it falls back to a placeholder title so the import never breaks.
- **QR codes:** generated locally with the `qrcode` package — no external service needed.

## Environment variables (`.env`)

See `.env.example` for the full list with comments. Key ones:

- `FINE_PER_DAY`, `LOAN_PERIOD_DAYS`, `GRACE_PERIOD_DAYS` — control automated fine calculation.
- `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` — enables Stripe payments and saved cards.
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` — enables Razorpay payments.
- `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` — real email delivery (optional, see above).
- `OVERDUE_CHECK_CRON`, `AUTO_FINE_DEDUCTION_CRON` — cron schedules for the two background jobs.

## Trying the automated jobs immediately

The overdue-notification and auto-fine-deduction jobs run on a daily cron schedule, but you can trigger
them on demand (handy for a demo) with:

```bash
curl -X POST http://localhost:4000/api/admin/run-overdue-check
curl -X POST http://localhost:4000/api/admin/run-auto-fine-deduction
```

## Trying QR checkout

1. Log in as a librarian, open **Manage Books**, and note the small QR thumbnail next to any title
   (also visible full-size on each book's detail page).
2. As a logged-in member on a phone (or any device with a camera), open **Scan QR** in the nav and point
   the camera at that code — it opens the matching book page automatically, exactly as scanned.

## Project structure

```
server/
  index.js              Express app, static file serving, cron startup
  db.js                 SQLite schema (node:sqlite, zero native deps)
  seed.js                Demo data
  middleware/auth.js     JWT auth + role-based access control
  routes/                auth, books, loans, reservations, fines, payments,
                          branches, readingLists, analytics, recommendations
  utils/                 qrcode.js, isbnFetch.js, email.js
  jobs/                  overdueCron.js, autoFineDeduction.js
public/
  *.html                 Catalog, login/register, book detail, member dashboard,
                          admin console, QR scanner, shared reading lists
  css/style.css           Shared "scholarly" visual theme
  js/                     api.js (fetch/auth helper), payments.js (Stripe/Razorpay modal),
                          catalog.js, book.js, dashboard.js, admin.js, scan.js
uploads/                 Uploaded covers and e-book files (gitignored contents)
qrcodes/                 Generated QR code images (gitignored contents)
data/                    SQLite database file (gitignored)
```

## Notes on production hardening

This is a complete, runnable implementation of every requirement in the brief. Before a real production
deployment you'd want to additionally: put uploads/ebook downloads behind signed URLs or a CDN, add rate
limiting, rotate `JWT_SECRET`, configure the Stripe webhook endpoint (`/api/payments/stripe/webhook`) with a
public HTTPS URL, and move the SQLite file to a managed database if you expect concurrent write-heavy load.
