# ShopDesk delivery roadmap

## Release 1 — operational baseline

- Make clean frontend installs and builds reproducible.
- Validate all incoming money, stock, role, and payment values.
- Prevent receipt collisions and calculate the current business day in `Africa/Lusaka`.
- Use weighted-average purchase costing and surface authentication/API failures.
- Hide administrator-only navigation from cashiers and refresh affected screens after every mutation.
- Allow each browser workspace to save or reset a background-image URL.

## Release 2 — day-to-day retail workflows

- Add stock-adjustment UI with reason codes and movement history.
- Add receipt detail/print, sale voids and returns with manager approval.
- Add product deactivation, barcode scanner support, and multi-line purchasing.
- Add user activation, password reset/change, and audit events.

## Release 3 — operational resilience

- Introduce Alembic migrations and a tested backup/restore process.
- Add API integration tests for permissions, stock, sales concurrency, reports, and failure cases.
- Add cash-session opening/closing and reconciliation.
- Deploy PostgreSQL with HTTPS, restricted CORS, monitored logs, and secret management.

## Release 4 — scale and insight

- Split frontend bundles and reduce PWA precache size.
- Add report date ranges, exports, supplier history, and inventory valuation.
- Add role-aware dashboards and optional multi-branch support.
