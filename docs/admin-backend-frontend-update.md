# Admin backend changes: frontend update

2026-12-24 · branch `feat/admin-backend-requests`

## Summary

Every item in "Backend requests admin pages" is built, except the items under Not done yet. All paths are under `/api/v1`. Swagger at `/api-docs` documents the same routes.

Before the frontend can use these changes, deploy these three migrations in order:

1. `20261224000000_admin_requests_enum_values`: new enum values (notification types, transaction types, milestone REFUNDED).
2. `20261224000001_admin_requests_schema`: new columns and tables.
3. `20261224000002_admin_requests_backfill_and_permissions`: links existing transactions to projects, escrows and milestones, fills in dispute amounts, and grants the new permissions to existing roles.

Nothing is committed or migrated yet.

## Errors, permissions and notifications

### Error format

Every updated endpoint answers a failure with this body:

```json
{ "error": "Human message", "message": "Human message", "code": "STABLE_CODE" }
```

- 400 is validation: `VALIDATION_ERROR` or a more specific code.
- 403 is permission: `FORBIDDEN`.
- 404 is a missing record: `*_NOT_FOUND`.
- 409 is a state conflict: `NO_CHANGE`, `INVALID_TRANSITION` or `ALREADY_*`.
- Branch on `code`, never on the message text.
- Unexpected failures return 500 with `INTERNAL_ERROR` and a generic message. Internal error text no longer reaches the client.
- Some 409s carry extra fields, such as `allowedTransitions` (support ticket status) or `reportId` (duplicate report).

### New permissions

| Permission | Guards | Granted by migration to |
| --- | --- | --- |
| `disputes.decide` | POST dispute decision (can move escrow money) | SUPER_ADMIN, FINANCE_ADMIN |
| `payments.payout` | Manual payout, withdrawal approve/decline | SUPER_ADMIN, FINANCE_ADMIN |
| `moderation.view` | All GET `/admin/moderation/*` | SUPER_ADMIN, MARKETPLACE_MODERATOR, SUPPORT_ADMIN |
| `moderation.manage` | Assign, status and action on reports | SUPER_ADMIN, MARKETPLACE_MODERATOR |

SUPER_ADMIN passes every check. Hide buttons for actions the admin lacks permission for.

### New notification types

Rows marked (email) also send an email when the user allows it.

| Type | When |
| --- | --- |
| `DISPUTE_OPENED` | A milestone dispute was raised |
| `DISPUTE_MESSAGE` | An admin messaged a dispute party |
| `DISPUTE_EVIDENCE_REQUESTED` | An admin asked a party for evidence (email) |
| `DISPUTE_STATUS_CHANGED` | Dispute status changed |
| `DISPUTE_RESOLVED` | A decision was recorded (email when `notifyParties` is true) |
| `ESCROW_REFUNDED` | A dispute decision refunded escrow to the payer (email) |
| `SUPPORT_TICKET_ASSIGNED` | The user's ticket was assigned to an agent |
| `SUPPORT_TICKET_STATUS_UPDATED` | The user's ticket status changed |
| `REPORT_RECEIVED` | The user filed a report |
| `REPORT_RESOLVED` | The user's report was reviewed |
| `ACCOUNT_MODERATED` | The account was suspended, banned, restricted, reactivated or warned |
| `CONTENT_MODERATED` | A project, agreement or marketplace profile was moderated (email) |
| `WALLET_CREDITED_BY_ADMIN` | A manual payout credited the wallet (email) |
| `WITHDRAWAL_APPROVED` / `WITHDRAWAL_DECLINED` | A held withdrawal was reviewed (email) |

Notifications are now sent only after the database change commits.

## Disputes

Disputing a milestone now creates a Dispute row. A decision can pay collaborators or refund the payer from escrow in the same step.

### Admin endpoints (`/admin/disputes`)

| Method and path | Permission | What changed |
| --- | --- | --- |
| `GET /` | disputes.view | `assignedAdminId` takes an admin id, `unassigned` or `me`. `search` also matches the milestone title. `stats` adds `needsAttention`, `unassigned`, `assignedToMe` and `byStatus`. |
| `GET /assignees` | disputes.view | New. Returns `{ assignees: [{ id, email, role, canManageDisputes }] }`. Use it instead of the admins list, which requires admins.view. |
| `GET /:id` | disputes.view | Adds `amount`, `currency`, `transaction` (exact match only), `milestone` (collaborators, escrow `heldAmount`), `complainant`, `respondent`, `notes`, `evidence` (signed URLs valid for 1 hour), `auditLogs` (latest 50) and `auditLogsTotal`. |
| `PATCH /:id/assign` | disputes.manage | The assignee must be an active admin. |
| `PATCH /:id/status` | disputes.manage | Body: `{ status, reason? }`. |
| `POST /:id/notes` | disputes.manage | Body: `{ content }` (`note` is also accepted). |
| `POST /:id/messages` | disputes.manage | Body: `{ message, recipient, isInternal? }`. `recipient` is `COMPLAINANT`, `RESPONDENT` or `BOTH` (the default). |
| `POST /:id/request-evidence` | disputes.manage | Body: `{ requestedFrom, description, deadline? }`. `requestedFrom` is `COMPLAINANT`, `RESPONDENT`, `BOTH` or a userId. The deadline must be in the future. The status moves to AWAITING_RESPONSE. Returns `{ evidenceRequests, groupId, disputeStatus }`. |
| `POST /:id/decision` | **disputes.decide** | Body described below. |
| `GET /:id/audit-logs` | disputes.view | Each row has `actionType`, `description`, `adminName`, `adminRole` and `reason`. |

**Status transitions:**
- OPEN, UNDER_REVIEW and AWAITING_RESPONSE can move between each other or to CLOSED.
- Only recording a decision sets RESOLVED. Setting it directly returns `DECISION_REQUIRED`.
- RESOLVED can only move to CLOSED.
- CLOSED is final.

### Decision

```json
{
  "outcome": "CLIENT | COLLABORATOR | SPLIT | NONE",
  "resolutionSummary": "text",
  "supportingNotes": "optional",
  "clientRefundAmount": 0,
  "collaboratorPayoutAmount": 0,
  "notifyParties": true
}
```

`favoredParty` is still accepted in place of `outcome`.

| Outcome | Money | Milestone becomes |
| --- | --- | --- |
| COLLABORATOR | Each collaborator gets the full milestone amount | PAYMENT_RELEASED |
| CLIENT, no refund | Nothing moves | PENDING |
| CLIENT with `clientRefundAmount` | The whole milestone total (amount × collaborators) goes back to the payer's wallet | REFUNDED |
| SPLIT | Payout + refund must equal the total; the payout is split evenly between collaborators | PAYMENT_RELEASED, or REFUNDED if the payout is 0 |
| NONE | Nothing moves | PENDING |

**Error codes:** `AMOUNT_MISMATCH`, `AMOUNT_NOT_DIVISIBLE`, `INSUFFICIENT_ESCROW`, `NO_COLLABORATORS`, `INVALID_AMOUNT`, `RECIPIENT_NOT_VERIFIED`, `ALREADY_RELEASED`, `ALREADY_DECIDED`. Disputes that are not about a milestone return `MONEY_MOVEMENT_NOT_SUPPORTED` if the decision includes amounts.

Show the milestone total and the escrow `heldAmount` in the decision modal.

### User endpoints (`/disputes`, new; parties only, others get 404)

| Method and path | Notes |
| --- | --- |
| `GET /` | The user's disputes, with their role in each |
| `GET /:id` | Visible messages, the user's own evidence, open evidence requests, and the decision summary |
| `GET /:id/messages` | Admin messages addressed to the user or to BOTH, plus the user's own messages |
| `POST /:id/messages` | Body: `{ message }`. Limited to 30 an hour. |
| `POST /:id/evidence` | Multipart with `file` (20 MB maximum) or JSON with `url`. Optional fields: `requestId`, `title`, `description`, `note`. Returns `{ evidence, requestStatus, disputeStatus }`. |

The old route `PATCH /projects/escrow/disputes/:milestoneId/resolve` is removed. It never responded. The milestone dispute endpoint now also returns `disputeId`.

## Payments, transactions, withdrawals and escrow

All amounts are in NGN (naira, not kobo). Two new transaction types: `ESCROW_REFUND` and `ADMIN_CREDIT`.

### `/admin/payments`

| Method and path | Permission | Returns |
| --- | --- | --- |
| `GET /stats?dateStart&dateEnd` | payments.view | `totalVolume`, `completedVolume`, `escrowHeld`, `escrowFunded`, `escrowReleased`, `escrowRefunded`, `pendingWithdrawalsAmount`, `pendingWithdrawalsCount`, `refundCount`, `refundAmount`, `netRevenue`, `manualPayoutsAmount`, `flaggedTransactions`, `volumeByType`, and `definitions` (a short explanation of each figure, for tooltips) |
| `GET /transaction-types` | payments.view | Each transaction type and what it means |
| `POST /manual-payout` | **payments.payout** | Credits a user's wallet; body below |
| `GET /reports` | payments.view | `type` takes comma-separated values. Reversals are excluded. `summary` adds `volumeByType`, `meaningfulTotals`, `platformFeeTotal` (0), `currency` and `typeMeanings`. |

Manual payout body: `{ userId | email, amount, reason, idempotencyKey? }`. The key can also be sent in the `Idempotency-Key` header. Send a new UUID each time the modal opens.

- Sending the same key again returns the first payout with `duplicate: true`.
- The same key with a different payout returns 409 `IDEMPOTENCY_KEY_REUSED`.
- Without a key, the same user and amount within 2 minutes returns 409 `DUPLICATE_PAYOUT`.
- Deleted or banned accounts return 409 `ACCOUNT_NOT_PAYABLE`.

### `/admin/transactions`

- List filters: `search` (also matches the project name), `type` (comma-separated), `status`, `dateStart`, `dateEnd`, `userId`, `projectId`, `flagged=true`.
- Detail adds `project`, `milestone`, `escrow` (`heldAmount`, `fundingDeadlineInfo`), `agreement`, `agreementStatus`, `disputeId`, `payee { kind, id, name }`, `flag`, the exact-match payment record, and `statusEvents`.
- New: `POST /:id/flag` with `{ reason }` and `DELETE /:id/flag` with `{ reason? }` (payments.manage). Error codes: `ALREADY_FLAGGED`, `NOT_FLAGGED`.
- Remove the Release Escrow and Refund Payer buttons. Disputed escrow money now moves only through dispute decisions.

### `/admin/finance` (withdrawals)

- A withdrawal above `withdrawalApprovalThreshold` is held as `PENDING_APPROVAL`. The money is debited from the wallet, but nothing goes to the bank until an admin approves. By default there is no threshold, so nothing is held.
- `GET /withdrawals`: each row has `needsApproval`. `stats` has `totalWithdrawals`, `totalAmount`, `pendingApproval`, `pendingApprovalAmount`, `pending`, `processing`, `completed`, `completedAmount`, `failed`, `declined`, `pendingCount`, `pendingAmount` and `currency`.
- `GET /withdrawals/:id` adds `reviewedBy`, `reviewedAt`, `reviewDecision` and `reviewReason`.
- New: `PATCH /withdrawals/:id/approve` with `{ reason? }` sends the payout to Flutterwave. `PATCH /withdrawals/:id/decline` with `{ reason }` refunds the wallet. Both require **payments.payout**. Error codes: `WITHDRAWAL_NOT_PENDING_APPROVAL`, `WITHDRAWAL_ALREADY_REVIEWED` (both 409), `PAYOUT_FAILED`, `BANK_ACCOUNT_MISSING`.
- User withdrawals now enforce the minimum, maximum and daily limits. A held withdrawal answers `status: "PENDING_APPROVAL"`: show it to the user as awaiting review.
- `GET /subscription-payments` stats add amounts, `activeSubscriptions`, `paidActiveSubscriptions` and `monthlyRecurringRevenue` (annual plans count as price ÷ 12).

### `/admin/escrow`

- Each row adds `heldAmount` and `fundingDeadlineInfo { state, ... }`.
- Filters: `deadlineState` (`ON_TRACK | DUE_SOON | OVERDUE | FUNDED | NONE`) or `overdue=true`.
- Stats add amount totals, `overdueFunding` and `currency`.
- Milestones in the detail view add `collaboratorCount` and `totalAmount`.
- New milestone status `REFUNDED`, which counts as settled.
- There is no extend-deadline action.

## Support tickets

### Admin (`/admin/support-tickets`)

| Method and path | Permission | What changed |
| --- | --- | --- |
| `GET /` | support_tickets.view | New filters: `priority` (comma-separated `LOW,MEDIUM,HIGH,URGENT`), `slaBreached=true`, `assignedAdminId=me`. New sort: `sortBy=priority`. |
| `GET /summary` | support_tickets.view | `totalCount`, `openCount`, `inProgressCount`, `resolvedCount`, `closedCount`, `needsAttentionCount`, `unassignedCount`, `assignedToMeCount`, `slaBreachCount`, `slaFirstResponseHours` (4), `openByPriority`, `byCategory` |
| `GET /assignees` | support_tickets.view | New. Returns `[{ id, email, role, canManageTickets }]`. |
| `GET /audit-actions` | support_tickets.view | New. The exact values the audit `action` filter accepts. |
| `GET /:id` | support_tickets.view | Adds `description`, `attachments` (always an array), `linkedRecords: []` and `slaBreached`. Each message has `senderType` (`ADMIN` or `USER`), `senderId`, `senderName` and `sender`. |
| `GET /:id/messages` | support_tickets.view | Each message has the same sender fields. Also returns `userMessages`, the count of messages from the user. |
| `PATCH /:id/priority` | support_tickets.manage | New. Body: `{ priority }`. Returns 409 `NO_CHANGE` if the priority is already set. |
| `PATCH /:id/status` | support_tickets.manage | Error codes: `INVALID_TRANSITION` (includes `allowedTransitions`), `RESOLUTION_REQUIRED`, `NO_CHANGE`. |
| `GET /audit-logs` | support_tickets.view | `action` is now an exact match and takes comma-separated values. |

An SLA breach means an OPEN or IN_PROGRESS ticket older than 4 hours with no public admin reply. `firstResponseAt` is now set only by the first public reply. New tickets default to MEDIUM priority.

### User (`/user/security/support-requests`, new)

- `GET /support-requests` lists the user's tickets.
- `GET /support-requests/:id` returns the ticket with its non-internal messages.
- `POST /support-requests/:id/messages` with `{ message }`. A reply to a RESOLVED ticket reopens it. A CLOSED ticket returns 409.

## Moderation reports

### Users (`/reports`, new)

- `POST /reports` with `{ targetType: USER | PROJECT | AGREEMENT, targetId, category?: SPAM | HARASSMENT | FRAUD | COPYRIGHT | OTHER, reason, description? }`.
- `GET /reports` lists the user's own reports, with status only.
- Users can't report themselves (400 `SELF_REPORT`).
- Only parties to an agreement can report it (403 `NOT_A_PARTY`).
- A reporter can have only one unresolved report per target (409 `DUPLICATE_REPORT`, includes `reportId`).
- Limited to 10 an hour.
- `POST /projects/:id/report` still works and applies the same rules.
- The reported user never sees who reported them.

### Admin (`/admin/moderation`)

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /reports` | moderation.view | Filters: `status`, `category` (both comma-separated), `targetType`, `assignedAdminId` (`me`, `unassigned` or an id), `reportedUserId`, `projectId`, `dateFrom`, `dateTo`, `search`, `sortBy`, `sortOrder`. Returns `{ reports, summary, pagination }`. |
| `GET /reports/summary` | moderation.view | `total`, `byStatus`, `needsAttention`, `unassigned`, `assignedToMe`, `openByCategory` |
| `GET /reports/:id` | moderation.view | The report plus `target`, `reporter`, `reportedUser`, `previousReports` (earlier reports on the same target), `auditLogs`, `accountHistory` and `availableActions` |
| `GET /assignees` | moderation.view | `[{ id, email, role, canManage }]` |
| `PATCH /reports/:id/assign` | moderation.manage | Body: `{ assignedAdminId \| null }`. Error codes: `NO_CHANGE`, `REPORT_RESOLVED`, `ADMIN_INACTIVE`. |
| `PATCH /reports/:id/status` | moderation.manage | Body: `{ status: OPEN \| REVIEWED, reason? }`. Reopening a resolved report requires a reason. |
| `POST /reports/:id/action` | moderation.manage | Resolves the report. Body below. |
| `GET /audit-logs` | moderation.view | Filters: `action`, `adminId`, `targetType`, `targetId`, `targetUserId`, `dateFrom`, `dateTo`. Also returns `availableActions`. |

Action body: `{ action, reason, notes?, notifyTarget = true, notifyReporter = true, resolveRelated = false }`.

| action | Effect | Resulting status / actionTaken |
| --- | --- | --- |
| `WARN_USER` | Records a warning and notifies the user | ACTION_TAKEN / WARNED |
| `RESTRICT_USER`, `SUSPEND_USER`, `BAN_USER` | Account action, same as user moderation | ACTION_TAKEN / RESTRICTED, SUSPENDED or BANNED |
| `HIDE_CONTENT`, `REMOVE_CONTENT` | Project or agreement `moderationStatus` becomes HIDDEN or REMOVED. For a report on a user, their marketplace status changes. | ACTION_TAKEN / CONTENT_HIDDEN |
| `DISMISS` | Nothing changes | DISMISSED / NONE |

- `resolveRelated: true` also resolves the other open reports on the same target.
- Reporters are told only that their report was reviewed, not what action was taken.
- Response: `{ report, accountChange, contentChange, relatedReportsResolved }`.
- Error codes: `ALREADY_RESOLVED`, `NO_USER_TARGET`, `NO_CONTENT_TARGET`, `NO_CHANGE`, `INVALID_TRANSITION`.

## Marketplace moderation

Marketplace actions now change only marketplace visibility. The user's account itself is not affected.

**Profiles:** `POST /admin/marketplace/collaborators/:id/moderate` with `{ action: RESTRICT | HIDE | REMOVE | RESTORE, reason, notes?, notifyUser? }`.
- `SUSPEND` is still accepted and means REMOVE.
- Sets `marketplaceStatus` (`ACTIVE | RESTRICTED | HIDDEN | REMOVED`) and `marketplaceStatusReason`.
- `accountStatus` is no longer touched.

**Projects:** `POST /admin/marketplace/projects/:id/moderate` with `{ action: RESTRICT | HIDE | REMOVE | RESTORE | APPROVE | REJECT, reason, notes?, notifyOwner? }`.
- Sets `moderationStatus`, `moderationReason` and `moderatedAt`.
- REMOVE no longer deletes the project.

**Visibility:**
- Moderated profiles and projects are left out of the public directory and the marketplace.
- An owner can't reopen a moderated project to collaborators (403 `PROJECT_MODERATED`).

**Listing:**
- New filters: `marketplaceStatus`, `moderationStatus`, `approvalStatus`.
- `summary` adds `pendingReviewCount`, `moderatedProfilesCount` and `moderatedProjectsCount`.

**Audit:** `GET /admin/marketplace/audit` adds the filters `targetUserId`, `targetProjectId` and `action`. Each row adds `reason`, `notes` and `targetProjectId`.

**Error codes:** `NO_CHANGE`, `INVALID_ACTION`, `PROFILE_NOT_FOUND`, `PROJECT_NOT_FOUND`.

## User moderation

`POST /admin/users/all-users/:id/moderate` with `{ action: SUSPEND | RESTRICT | REACTIVATE | BAN, reason, notes? }`.

- Allowed transitions:
  - SUSPEND from ACTIVE or RESTRICTED.
  - BAN from ACTIVE, RESTRICTED or SUSPENDED.
  - RESTRICT from ACTIVE.
  - REACTIVATE from SUSPENDED, RESTRICTED or BANNED.
- Error codes: `INVALID_ACTION`, `REASON_REQUIRED`, `USER_NOT_FOUND`, `NO_CHANGE`, `INVALID_TRANSITION`.
- SUSPEND, BAN and RESTRICT sign the user out everywhere. RESTRICTED accounts still can't log in.
- `GET /admin/users/all-users/:id/audit-history` rows have `action`, `reason`, `details`, `adminName`, `adminRole` and `createdAt`.

## Settings and public config

Every `PATCH /admin/settings/*` takes an optional `reason` (up to 500 characters) and returns:

```json
{ "message": "...", "settings": {}, "changedFields": [], "significantChanges": [], "warnings": [], "warning": null }
```

A body that contains only `reason` returns 400 `NO_CHANGES`.

| Method and path | What changed |
| --- | --- |
| `PATCH /general` | New fields: `tagline`, `platformWebsite`, `dateFormat` (`DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY-MM-DD`, `DD MMM YYYY`, `MMM DD, YYYY`). `timezone` must be a valid IANA name. |
| `GET` / `PATCH /payments` | New. Fees: `platformFeePercent`, `escrowProcessingFeePercent`, `disputeFeeAmount`. Withdrawals: `minWithdrawalAmount`, `maxWithdrawalAmount`, `dailyWithdrawalLimit`, `withdrawalApprovalThreshold`, `withdrawalProcessingTime`, `newSellerPayoutHoldDays`. Payment methods: `cardPaymentsEnabled`, `bankTransferPaymentsEnabled`, `ussdPaymentsEnabled`, `walletPaymentsEnabled`. |
| `POST /notifications/announcement` | Returns 409 `ANNOUNCEMENTS_DISABLED` when announcements are turned off. |
| `DELETE /notifications/announcement` | New. Takes the banner down. Returns 409 `NO_ACTIVE_ANNOUNCEMENT` if none is live. |
| `GET /history` | New alias for `/users/history`. Covers all settings groups. |
| `GET /categories` | New. The settings groups and their fields. |

`GET /config` (public) now includes:
- `platform { name, tagline, website, supportEmail, dateFormat, timezone, maintenanceMode }`
- `announcement`
- `fees`
- `withdrawals`
- `paymentMethods { card, bankTransfer, ussd, wallet }`

## Dashboard

Widgets are now gated by permissions, not role names. A widget the admin can't see returns `{}` or omits its keys.

| Method and path | Who | Returns |
| --- | --- | --- |
| `GET /dashboard/admin/stats/users` | users.view | `totalUsers` (excludes deleted and deactivated accounts), `activeUsers`, `suspendedUsers`, `bannedUsers`, `restrictedUsers`, `newUsersThisMonth` |
| `GET /dashboard/admin/stats/projects` | projects.view or marketplace.view | `totalProjects`, `activeProjects`, `completedProjects`, `moderatedProjects` |
| `GET /dashboard/admin/stats/pending` | per permission | `identityVerificationRequests`, `openDisputes`, `supportTickets`, `reportedItems`, `pendingWithdrawals`, `flaggedTransactions`, `total`, `definitions` |
| `GET /dashboard/admin/stats/finance` | payments.view or finance.view | New. The same figures as `/admin/payments/stats`. |
| `GET /dashboard/admin/activities?limit&source` | any admin | Admin actions: `[{ id, action, description, reason, adminName, adminRole, target { type, id, name }, createdAt }]`. Admins with admins.view see all actions; other admins see their own plus those in areas they can view. `source=users` returns the old feed (SUPER_ADMIN only). |
| `GET /dashboard/admin/pending-actions?limit` | per permission | Each item is `{ id, type, title, subtitle, status, createdAt, link }`, oldest first. |
| `GET /dashboard/admin/search?q&limit` | per permission | New. `results` holds `users`, `projects`, `supportTickets`, `disputes`, `reports` and `transactions`, each as `{ items, hasMore }`. `q` must be at least 2 characters. |

Items that need attention:
- Disputes: OPEN, UNDER_REVIEW and AWAITING_RESPONSE.
- Tickets: OPEN and IN_PROGRESS.
- Reports: OPEN and REVIEWED.
- Withdrawals: PENDING_APPROVAL.

## Defaults chosen (can be changed)

| Topic | Default |
| --- | --- |
| Milestone disputes | Create a Dispute row. Amount = milestone amount × number of collaborators. |
| CLIENT decision | With no refund, the milestone resets to PENDING. A refund must cover the whole milestone total; use SPLIT for a partial refund. |
| Who decides | `disputes.decide` (Finance admin and Super admin) |
| Manual payout | A wallet credit, not a bank transfer |
| Withdrawal approval | Only above the threshold. Off until a threshold is set. |
| Transaction actions | Flag and unflag only |
| Escrow deadline | State shown only. No extend action. |
| Currency | NGN only |
| Restricted accounts | Still blocked at login |
| SLA | 4 hours to the first public reply |

## Not done yet

- Fee, payment-method and `newSellerPayoutHoldDays` settings are stored and exposed, but not yet applied. Only the withdrawal limits and the approval threshold are enforced.
- HIDDEN and REMOVED agreements are marked, but the workspace still shows them to their parties.
- Support tickets have no linked records. Users can't set a priority when creating a ticket.
- Profiles have no location or rating fields.
- `REMOVE_CONTENT` is stored as `actionTaken: CONTENT_HIDDEN`. The exact action is in the audit details.
