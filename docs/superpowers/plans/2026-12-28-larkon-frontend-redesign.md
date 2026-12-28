# Larkon Frontend Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the entire Hostlive frontend presentation with the Larkon design system from `design-assets/` (UI, UX, shell architecture, icons, logos, assets, light/dark theme) without changing API or business behavior.

**Architecture:** Bootstrap 5.3.3 + compiled Larkon CSS (extracted from `design-assets/design.html`) and `tokens.css` loaded globally, Play + Hanken Grotesk via `next/font/google`, shared Boxicons icon mapping, React Larkon shells (`.wrapper` / `.topbar` / `.main-nav` / `.page-content`) for admin and host, and all existing page components rewritten from Tailwind utility classes to Bootstrap/Larkon classes. API clients, state, hooks, copy, and workflows stay intact.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Bootstrap 5.3.3/Larkon CSS, Boxicons from `design-assets`, Playwright screenshots.

**Spec:** `docs/superpowers/specs/2026-12-28-larkon-frontend-redesign-design.md`

## Global Constraints

- Visual source of truth: `design-assets/` only (tokens, Larkon/CSS, logo, icons, images). No Dashtrap or MDI in runtime.
- Theme: light default + dark toggle stored in `localStorage` under `hl_theme`, applied to `<html data-bs-theme="...">`.
- Fonts: Play (body) + Hanken Grotesk (heading) only, from Google via `next/font/google`.
- Primary token `--lk-primary: #ff6c2f`; use semantic tokens; verify text contrast meets WCAG 2.2 AA.
- Preserve all existing Indonesian copy, domain terms, API calls, state, routes, and permissions.
- No business logic, schema, or endpoint changes.
- No new dependencies; do not add a UI library.
- Keep `src/components/shared/icons.tsx` exporting all existing icon component names so call sites don't break.
- Intermediate tasks may leave not-yet-rewritten pages unstyled, but typecheck/tests/build must stay green after each task.

## Review Focus

- Dark theme: every surface, modal, table, badge, input, and chart stays readable after toggle; no white-on-white or dark-on-dark.
- Mobile 390px host flow: no horizontal overflow, bottom nav and primary live buttons remain reachable and tappable.
- Long content: long product/shop names, host names, and wide report tables clip/wrap without breaking layout.
- Modal/drawer: keyboard focus enters the dialog, Escape closes, focus returns, backdrop closes only when intended; print view remains clean.
- Theme persistence: stored theme applies before first paint and survives reload/navigation/login.

---

### Task 1: Larkon asset/CSS pipeline and root theme

**Files:**
- Create: `public/design-assets/tokens.css`, `public/design-assets/larkon.css`, `public/design-assets/assets/**`
- Modify: `src/app/layout.tsx`, `src/app/globals.css`
- Verify: `README.md` only later (Task 13)

**Interfaces:**
- Consumes: `design-assets/design.html` inline `<style>`, `design-assets/tokens.css`, `design-assets/assets/`.
- Produces: `/design-assets/tokens.css`, `/design-assets/larkon.css`, `/design-assets/assets/...`; root classes `font-body`/`font-display` via CSS vars `--font-play`, `--font-hanken`; `<html>` attributes `data-bs-theme="light"` default, `data-menu-color="dark"`, `data-topbar-color="light"`; inline pre-paint theme script reading `hl_theme`.

- [ ] **Step 1:** Copy `design-assets/tokens.css` and `design-assets/assets/` to `public/design-assets/` (keep `design-assets/` source untouched). Extract the single `<style>` text from `design-assets/design.html` into `public/design-assets/larkon.css` with a Node one-liner; keep the CSS complete rather than risk breaking components.
- [ ] **Step 2:** Rewrite `src/app/layout.tsx` to load Play and Hanken Grotesk via `next/font/google`, add `<link rel="stylesheet" href="/design-assets/tokens.css" />` and `/design-assets/larkon.css` before app styles, point favicon to `/design-assets/assets/logo/favicon.ico`, add inline pre-paint theme script and `<body className="font-body">`, keeping all metadata text.
- [ ] **Step 3:** Rewrite `src/app/globals.css` removing Tailwind import/theme/layers; set `:root` font vars (`--font-body`, `--font-display`), body base from Larkon tokens, heading font, selection/focus/scrollbar tokens, `@font-face` Boxicons from `/design-assets/assets/icons/boxicons.woff2`, print helpers, reduced-motion rules, and app-only helpers (`.num`, `.print-hidden`, `.host-bottom-nav`, `.app-page-header`). Do not define a parallel palette; use `var(--lk-*)`/`var(--bs-*)`.
- [ ] **Step 4:** Verify `Test-Path public/design-assets/larkon.css` true and length > 500000; `npm run typecheck`; `npm run build`; grep no `@import "tailwindcss"` in `globals.css`.

### Task 2: Shared icons, brand, modal/alert/spinner, theme control

**Files:**
- Modify: `src/components/shared/icons.tsx`, `src/components/shared/BrandMark.tsx`, `src/components/shared/ui.tsx`
- Create: `src/components/shared/ThemeToggle.tsx`
- Modify: `src/app/globals.css` only if shared helpers are needed

**Interfaces:**
- Consumes: existing named icon exports and props `IconProps`; existing `BrandMark({ tone, compact, subtitle })`; `Modal({ open, onClose, title, description, children, footer, size, side })`; `Alert({ tone, children })`; `Spinner({ className })`.
- Produces: `ThemeToggle()` client component reading/writing `localStorage.hl_theme` and `document.documentElement.dataset.bsTheme`; all existing icon exports preserved but rendered as `<i className={`bx bx-*`}>`.

- [ ] **Step 1:** Replace `icons.tsx` MDI map with Boxicons map for every existing export; keep `aria-hidden`, size/className/style props. Remove MDI-specific size regex if Boxicons sizing comes from CSS/className; ensure decorative icons stay `aria-hidden`.
- [ ] **Step 2:** Rewrite `BrandMark` using `/design-assets/assets/logo/logo-light.png` (dark surfaces) and `logo-dark.png` (light surfaces) plus `logo-sm.png`; preserve `compact`/`subtitle`/`tone` API.
- [ ] **Step 3:** Rewrite `Modal`, `Alert`, `Spinner` to Larkon/Bootstrap markup: `.modal.d-block` + `.modal-dialog` (side => `.modal-dialog-end`/custom `.app-drawer` using tokens), `.modal-content`, `.modal-header`, `.modal-body`, `.modal-footer`, `.alert.alert-{tone}`, `.spinner-border`; keep focus trap, Escape, restore focus, body scroll lock, backdrop click handling.
- [ ] **Step 4:** Add `ThemeToggle` with `.btn.btn-soft-secondary.btn-icon` or `.topbar-button` style, `aria-label` ("Mode gelap"/"Mode terang"), icons `bx-moon`/`bx-sun`; toggle `data-bs-theme` and localStorage.
- [ ] **Step 5:** Verify `npm run typecheck`, `npm run test:unit`, `npm run build`.

### Task 3: Admin and host shell architecture

**Files:**
- Modify: `src/components/admin/AdminShell.tsx`, `src/components/host/HostShell.tsx`, `src/components/admin/admin-period.tsx`, `src/app/globals.css` (app shell helpers only)

**Interfaces:**
- Consumes: `ThemeToggle`, icon exports, `useAdminPeriod`, existing `user` props; existing admin/host routes.
- Produces: unchanged `AdminShell({ user, children })`, `HostShell({ user, children })`, `AdminPeriodProvider`, `useAdminPeriod`, `monthLabelOf`.

- [ ] **Step 1:** Rewrite `AdminShell` markup to Larkon `.layout-wrapper`/`.wrapper` with `header.topbar`, `aside.main-nav` (nav items Dashboard, Live Studio, Pesanan, Laporan, Keuangan, Pengaturan, Profil; admin link to Tampilan Host), `.page-content > .container-fluid`, footer. Keep sidebar collapse toggle (desktop `data-menu-size`/condensed class), mobile drawer state with backdrop + Escape, MonthPicker, Clock, ThemeToggle, user block, logout. Preserve `AdminPeriodProvider` and URL query behavior.
- [ ] **Step 2:** Rewrite `HostShell` mobile-first: Larkon `.wrapper` with compact topbar, desktop `.main-nav`, mobile bottom nav (Beranda, Riwayat Live, Performa Saya, Profil Saya) with icons and ≥44px targets; admin extras ("Ruang admin") for admin users; ThemeToggle + logout.
- [ ] **Step 3:** Style `admin-period.tsx` controls with `.form-select`/`.form-control` + Larkon icon button classes; keep all handlers/URL/localStorage logic.
- [ ] **Step 4:** Verify `npm run typecheck`, `npm run build`; check both shell components still render without hooks-order changes.

### Task 4: Login and profile pages

**Files:**
- Modify: `src/components/auth/LoginForm.tsx`, `src/components/shared/ProfileClient.tsx`

**Interfaces:**
- Consumes: `api`, `Alert`, `Spinner`, `BrandMark`, icon exports, `ThemeToggle`.
- Produces: unchanged login API payload/behavior and profile PATCH/avatar flows.

- [ ] **Step 1:** Rewrite `LoginForm` to Larkon centered card layout on token background, logo + heading, explicit labels, `.form-control`, `.btn.btn-primary.w-100`, error alert, ThemeToggle in corner; keep submit busy/error/navigation behavior.
- [ ] **Step 2:** Rewrite `ProfileClient` from minified JSX to readable Larkon cards/forms: avatar preview with fallback `/design-assets/assets/images/users/dummy-avatar.jpg`, file input, delete button, name form, password form; keep fetch endpoints/messages/validation.
- [ ] **Step 3:** Verify `npm run typecheck`, `npm run build`.

### Task 5: Host home flow

**Files:**
- Modify: `src/components/host/HostHomeClient.tsx`

**Interfaces:**
- Consumes: existing `usePolling`/`useServerNow`/`newIdempotencyKey`, `api`, `ApiError`, `Modal`, `Alert`, `Spinner`, icons, Larkon tokens.
- Produces: unchanged `/api/host/home` consumption, start/stop/viewers/backup/continue handlers and idempotency behavior.

- [ ] **Step 1:** Rewrite studio picker, live-type radio cards, live active card (timer, backup status, stop/continue buttons), backup panel, viewers form, and continue modal in Larkon/Bootstrap markup. Use primary CTA for start/live finish, large touch targets, status badges with text, spinner states.
- [ ] **Step 2:** Keep responsiveness: one column at 390px, two-column actions at ≥768px; ensure no horizontal overflow from timer/status text.
- [ ] **Step 3:** Verify `npm run typecheck`, `npm run build`.

### Task 6: Host history and performance pages

**Files:**
- Modify: `src/components/host/HostSessionsClient.tsx`

**Interfaces:** consumes unchanged `/api/host/sessions` payload and `mode` prop.

- [ ] **Step 1:** Rewrite performance mode with Larkon KPI cards, target progress `.progress` using token colors, TMS evaluation card, per-studio list, small-screen readable wrapping.
- [ ] **Step 2:** Rewrite history mode with card/list or responsive table, pagination buttons, empty state using design-assets visual/icon, status/verified badges.
- [ ] **Step 3:** Verify `npm run typecheck`, `npm run build`.

### Task 7: Admin dashboard

**Files:**
- Modify: `src/components/admin/AdminDashboardClient.tsx`

**Interfaces:** consumes unchanged `/api/admin/dashboard` response, `usePolling`, `useServerNow`.

- [ ] **Step 1:** Rewrite header, KPI cards (GMV aktual, pesanan teratribusi, perlu ditinjau, belum terhubung), studio status cards, review list, and latest-import card using Larkon `.card`, `.card-body`, `.avatar`, badges, icons.
- [ ] **Step 2:** Keep 30s polling, links to `/admin/studio?tab=review` and `/admin/pesanan?attributed=no`, and all derived text.
- [ ] **Step 3:** Verify `npm run typecheck`, `npm run build`.

### Task 8: Admin live studio, slot board, session drawer, missed session modal

**Files:**
- Modify: `src/components/admin/AdminStudioClient.tsx`, `src/components/admin/StudioSlotBoard.tsx`, `src/components/admin/SessionDetailDrawer.tsx`, `src/components/admin/AddMissedSessionModal.tsx`

**Interfaces:**
- Keep `boardSlotStart` and `isFullSlot` exports and behavior; keep all API calls/endpoints and modal/period state.
- Session drawer uses `Modal side` with Larkon styling.

- [ ] **Step 1:** Rewrite `StudioSlotBoard` cards/grid/legend/add-missing buttons with Bootstrap/Larkon classes while preserving `isFullSlot` guard for partial slots.
- [ ] **Step 2:** Rewrite `AdminStudioClient` tabs (`nav-tabs`), monitoring studio cards, history filter bar/table/cards, review sections, action buttons and pagination.
- [ ] **Step 3:** Rewrite `SessionDetailDrawer` cards, detail grid, backup panel, order breakdown table, correction form, preview box, history list using Larkon forms/cards/tables; preserve all handlers, disabled states, Escape/focus behavior, and `AdminSettings` type.
- [ ] **Step 4:** Rewrite `AddMissedSessionModal` form controls and error state with Bootstrap/Larkon classes; preserve prefill/validation/API body.
- [ ] **Step 5:** Verify `npm run typecheck`, `npm run test:unit`, `npm run test:db`, `npm run build`.

### Task 9: Admin orders and import workflow

**Files:**
- Modify: `src/components/admin/AdminOrdersClient.tsx`

**Interfaces:** consumes `/api/orders`, `/api/imports`, `/api/imports/preview`, `/api/imports/commit`, `/api/orders/assign`, `/api/settings`; preserves all payload/state logic.

- [ ] **Step 1:** Rewrite filter form (labels, `form-control`/`form-select`, buttons), orders table (`.table.table-hover.table-responsive-wrap`), pagination, import history table, and empty/error/loading states.
- [ ] **Step 2:** Rewrite import modal (studio/file controls, preview summary, approval warning, issue table, result) and assign modal with Larkon/Bootstrap cards, alerts, badges, radio list, form validation display.
- [ ] **Step 3:** Verify `npm run typecheck`, `npm run test:unit`, `npm run build`.

### Task 10: Admin reports

**Files:**
- Modify: `src/components/admin/AdminReportClient.tsx`

**Interfaces:** consumes `/api/reports`, `/api/reports/host`, `/api/reports/verify`, `/api/reports/finalize`, `/api/reports/export`; preserves charts data computations and finalize/reopen modals.

- [ ] **Step 1:** Rewrite header/filter/period controls, completeness strip, tabs, KPI cards, section tables/cards.
- [ ] **Step 2:** Re-skin SVG charts using CSS variables (`var(--lk-primary)`, semantic colors) and give responsive containers; keep tooltips/aria labels/data.
- [ ] **Step 3:** Rewrite host detail drawer, daily recap modal, finalize/reopen modals with Larkon modal/table/button classes; preserve print-hidden classes and print layout.
- [ ] **Step 4:** Verify `npm run typecheck`, `npm run build`.

### Task 11: Admin finance

**Files:**
- Modify: `src/components/admin/AdminFinanceClient.tsx`

**Interfaces:** consumes unchanged `/api/finance` + `/api/finance/orders`; preserves all form payloads/actions and summary hooks.

- [ ] **Step 1:** Rewrite tabs (`nav-tabs`), ringkasan cards, tables, search/filter controls, pagination with Larkon/Bootstrap components/tokens.
- [ ] **Step 2:** Rewrite all form modals/fields (account, commission opening, withdrawal, status, expense, asset, movement, reconcile) with labeled `form-control`/`form-select` and busy/error states; keep payload shape exactly.
- [ ] **Step 3:** Verify `npm run typecheck`, `npm run build`.

### Task 12: Admin settings

**Files:**
- Modify: `src/components/admin/AdminSettingsClient.tsx`

**Interfaces:** consumes unchanged `/api/settings`, `/api/settings/targets`, `/api/settings/studios`, `/api/settings/users`; preserves audit pagination/props.

- [ ] **Step 1:** Rewrite TargetsCard, AddStudioCard, AddUserCard, studio cards, accounts table, audit table/pagination with Larkon cards/tables/forms/badges.
- [ ] **Step 2:** Rewrite studio/user edit modals with Larkon modal/forms; preserve validation/disabled rules/delete confirmation.
- [ ] **Step 3:** Verify `npm run typecheck`, `npm run build`.

### Task 13: Cleanup, docs, and full verification

**Files:**
- Modify: `package.json`, remove `postcss.config.mjs`, delete `public/dashtrap/` and `public/dashtrap-documentation/` if present, `README.md`, `DESIGN.md`, `scripts/visual-check.mjs`, `scripts/check-host-responsive.mjs` if selectors changed.

- [ ] **Step 1:** Confirm no runtime references to `dashtrap`, `mdi`, or Tailwind utility patterns remain in `src/`; remove Tailwind devDependencies (`tailwindcss`, `@tailwindcss/postcss`) and `postcss.config.mjs`; update README asset/design section to Larkon `design-assets`; fill root `DESIGN.md` with adopted Larkon tokens/components/theme rules.
- [ ] **Step 2:** Update visual scripts only where old text/selector assumptions break; keep business scenarios unchanged.
- [ ] **Step 3:** Run `npm run typecheck`, `npm run test:unit`, `npm run test:db`, `npm run build`.
- [ ] **Step 4:** Start server and run browser verification for login, admin pages (dashboard, studio, pesanan, laporan, keuangan, pengaturan), host pages (beranda, riwayat, performa) at 390/768/1440px in light and dark; check no console/page errors, no horizontal overflow, screenshots saved, keyboard focus/Escape works, contrast check for primary button/text tokens.
- [ ] **Step 5:** Record verdict + any residual issues; do not claim complete until commands/results are shown.
