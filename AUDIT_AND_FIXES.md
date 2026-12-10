# Audit & Fixes — Mysuru Paakashale ERP

Full read-through of the codebase (not just the Subscriptions module), cross-checked
against `firestore.rules`, `storage.rules`, and a real `tsc -b` + `vite build` +
`oxlint` + `npm audit` run. Everything below was verified against the actual code,
not assumed from file names or comments — several existing comments/docs in this
repo turned out to be stale and are called out where relevant.

## 1. The reported Subscriptions bug — verified, with one correction

The original diagnosis was **mostly right**:

- ✅ `AdminSubscriptionsPage.tsx` was a placeholder. **Fixed** — full implementation below.
- ✅ `subscriptionRepository.ts` had no admin methods. **Fixed** — added.
- ⚠️ **Not reproducible as described:** "subscriptions are created with `status: 'pending'`, so the customer hook's `['active','pending_payment']` filter misses them." I checked every place a subscription's `status` is written — `subscriptionService.createSubscription()` correctly uses `'pending_payment'`, matching what `useMySubscription`/`getActiveSubscriptionByCustomerId` query for. `'pending'` only legitimately exists on the *separate* `ManualPayment.status` field (a different collection). There's no live code path that writes `status: 'pending'` onto a subscription document — I didn't change this because there was nothing to change. If you saw this in practice, it'd be worth screenshotting *which* subscription and its exact `status` value.

## 2. Critical security fixes

1. **Removed `elevateToAdmin`** (`functions/src/index.ts`) — a public, unauthenticated HTTP endpoint that granted **full admin rights to any account** given just an email in the URL. Marked "TEMPORARY FOR TESTING" but still present and deployable. This was the most serious finding — if `functions/` was ever deployed, anyone who found the URL could take over the whole ERP.
2. **Closed a free-subscription-activation hole** (`firestore.rules`, `subscriptions/{id}` update rule) — customers could previously write `{ status: 'active' }` to their own subscription directly via the SDK (bypassing the app UI entirely) and get active service with **zero payment**, because the rule only checked *which* field changed, not what it changed to. Now restricted to the exact transitions the app actually offers (pause↔resume, →cancelled, cancelled/expired→pending_payment). Admin access is unaffected.
3. **Fixed the "Renew" button** (`SubscriptionDetailsPage.tsx`) to match #2 — it used to send a lapsed/cancelled subscription straight to `'active'` with no new payment step. It now goes to `'pending_payment'`, same as a brand-new subscription, and the existing "submit payment" banner picks it up automatically.
4. **Tightened the `notifications` create rule** — any signed-in customer could previously create a notification with any `recipientId`/`type`/message, i.e. spam or impersonate a system notification to any other user. Now limited to a specific allow-list of customer-triggered types, truthfully attributed, and only to an actual admin recipient.
5. **Fixed `storage.rules`** — the `meal-plan-images` write rule and `delivery-proof` read rule checked `request.auth.token.role`, a Firebase Auth **custom claim**. Nothing in this app's real architecture sets that claim anymore (roles live in Firestore — see the "Phase 3" comments already in the code); so in practice **no admin could ever upload a meal-plan image, and no admin/kitchen staff could ever view a delivery-proof photo.** Switched both to the same Firestore-role check `isAdmin()`/`isKitchen()` the rest of the file already uses.
6. **Leaked credentials** — the uploaded zip contained two stale full-project backup archives (`mysuru-paakashale-erp.zip`, `project_source.zip`) at the repo root, each bundling a captured `.env.local` with real, populated Firebase project config. I removed both from the delivered project. **Action needed on your end:** if these were ever pushed to git, purge them from history (`git filter-repo` or BFG) — Firebase web config isn't secret by design, but the whole point of `.gitignore`-ing `.env.local` is defeated if it's sitting inside a committed zip. Worth a quick look at whether anything else in your real git history has similar leftovers.

## 3. Functional bugs fixed

7. **Three `require()` calls that throw at runtime.** This is a Vite/browser ESM bundle — `require()` doesn't exist there (that's a Node/CommonJS thing). Each of these threw `ReferenceError: require is not defined`:
   - `subscriptionRepository.addSkip()` — broke the customer "skip a meal day" feature completely.
   - `useMySubscription.ts` → `useSkipDay()` — threw on every render wherever the hook was used (likely broke the whole Subscription Details page's skip UI).
   - `paymentService.submitPayment()` — silently swallowed by a `try/catch`, so admins were never notified in-app when a customer submitted a payment.
   
   All three converted to normal top-of-file imports (checked for circular-import risk first — none).

## 4. New: full Admin Subscriptions module

- `subscriptionRepository.ts`: added `getSubscriptionsPaginated()` (cursor-paginated, mirrors `paymentRepository`), `getAllSubscriptions()`, `updateStatus()`.
- `subscriptionService.ts`: added `approveSubscription`, `rejectSubscription`, `pauseSubscription`, `resumeSubscription` — this is the business-service layer the README already documented (`subscriptionService.pauseSubscription()`) but never actually existed until now.
- `notificationService.ts`: added `notifySubscriptionPaused/Resumed/Rejected` (the paused/resumed notification *types* already existed in the type union, just no sender function).
- `useAdminSubscriptions.ts` (new): list + approve/reject/pause/resume hooks, with audit logging and customer notifications on every action, matching how Staff Management / Payment Verification already work.
- `AdminSubscriptionsPage.tsx`: tabs (All / Pending / Active / Paused / Expired / Cancelled), search, a table with Customer, Phone, Plan, Start/End Date, Status, and a detail dialog with contextual Approve/Reject/Pause/Resume actions and a confirm step — same visual language as `PaymentVerificationPage.tsx`.
- `firestore.indexes.json`: added the `(status, createdAt)` composite index this needs.

**Design note:** "Approve" on this page is a direct admin override (for payments confirmed off-platform) — it does *not* replace the existing Payment Verification queue, which remains the primary path (customer submits proof → admin verifies → subscription activates automatically). Both are wired to the same underlying state machine.

## 5. Before this goes live

- [ ] Deploy the updated rules: `firebase deploy --only firestore:rules,storage:rules`
- [ ] Deploy the new index: `firebase deploy --only firestore:indexes` (composite indexes can take a few minutes to build)
- [ ] Rotate/review git history for the leaked `.env.local` copies (see §2.6)
- [ ] Re-deploy `functions/` (or better, retire it — see below) so the `elevateToAdmin` removal actually takes effect if it was ever live

## 6. Found, not fixed — flagging for you to prioritize

- **Four other Admin pages are placeholders too:** ~~`AdminOrdersPage`, `AdminCustomersPage`, and (partially) `AdminKitchenPage`/`AdminAccountsPage` are all the same "under construction" stub as Subscriptions was.~~ **Resolved (verified against current codebase):** `AdminOrdersPage.tsx`, `AdminCustomersPage.tsx`, `AdminKitchenPage.tsx`, and `AdminAccountsPage.tsx` are all full implementations.
- **`functions/` is dead code that contradicts the documented architecture.** ~~`functions/` still exists, requires the paid Blaze plan, and duplicates `generateDailyOrders`/monthly billing logic...~~ **Resolved (verified against current codebase):** `functions/` has been deleted from the repository.
- **`PaymentVerificationPage.tsx` pagination doesn't actually paginate** — ~~`useAdminPayments(status, page)` takes a `page` number but the query function never passes a cursor...~~ **Resolved (verified against current codebase):** `PaymentVerificationPage.tsx` now uses cursor pagination via `useAdminPayments(status, lastDocSnap)` (`src/features/customer/hooks/usePayments.ts`), passing `lastDocSnap` to `paymentRepository.getPaymentsPaginated(filter, 20, lastDocSnap)`.
- **Payment amount/subscription tampering:** ~~the `payments` create rule doesn't verify the `subscriptionId` a customer submits actually belongs to them, or that `amount` is positive.~~ **Resolved (verified against current codebase):** `firestore.rules` (`match /payments/{paymentId}` `allow create`) now enforces `request.resource.data.amount is number && request.resource.data.amount > 0`, verifies `subscriptionId` exists, and checks `get(.../subscriptions/...).data.customerId == request.auth.uid`.
- **Minor auth hardening:** ~~`authService.ts`'s error-message map returns a distinct "No account found with that email" for `auth/user-not-found`...~~ **Resolved (verified against current codebase):** `src/features/auth/services/authService.ts` now maps `auth/user-not-found` to `"Incorrect email or password."`, `mapAuthError(..., "resetPassword")` returns a generic reset message, and `resetPassword()` silently returns on `auth/user-not-found` without leaking account existence.
- **Dependency vulnerabilities:** ran `npm audit fix` (safe fixes applied — 9→8, cleared the one high-severity issue). The remaining 8 are all moderate, all in dev-only tooling (`firebase-tools`) or `exceljs`'s transitive `uuid`, and only fixable via a breaking major-version downgrade — didn't force that without your sign-off.
- **No test suite exists** — `package.json` has no test runner at all (no Jest/Vitest/Playwright)... *(Historical context from Phase 1. As of Phase 3, a full test suite exists with 35 test files and 387 tests passing).*
- **Several stale comments** reference files from an earlier architecture that no longer exist (`functions/src/auth/onUserCreate.ts`, `functions/src/types/shared.types.ts`) — harmless but confusing if you or another AI goes looking for them. Left as-is to keep this diff focused; happy to do a comment-cleanup pass separately.

## 7. On "unhackable"

No app is unhackable — that's not a real state, just a direction to keep moving in. What I can say concretely: the two most severe issues I found (the public admin-elevation endpoint, and the free-subscription-self-activation gap) are closed, the role-check inconsistency in Storage rules is fixed, and the write path is now enforced by the rules file itself. The follow-up list above is the honest next set of things worth tightening.


## 8. Phase 2 (Startup Performance & Additional Fixes)
- Added massive test suite (379 tests via Vitest) covering security, business logic, and UI.
- Admin dashboard pages (Orders, Customers, Kitchen, Accounts) have all been fully implemented.
- **Startup Performance Fix:** Removed blocking profile lookup in \AppShell.tsx\ and added an optimistic synchronous \localStorage\ cache in \AuthContext.tsx\. Time to initial dashboard paint is now ~1.6s, eliminating the previous 17s+ loading screen block while preserving absolute Firebase/Firestore authority. Detailed metrics in \PERFORMANCE_FIX_REPORT.md\.

