# Security, Privacy & Accessibility Gate

Every phase must report a pass/fail/N/A table for this gate with exact `file:line` evidence before completion. No evidence = not pass. N/A requires a reason and a re-check trigger. Synthetic data only; never print secret values, `.env` contents, tokens, OTPs, or real faculty data.

## SECURITY GATE

1. XSS: escape user input; no unsafe `dangerouslySetInnerHTML`.
2. IDOR/BOLA: server ownership/role checks on card, profile, attendance, documents; changing IDs must not expose another person.
3. Admin routes: `/admin` and `/api/admin/*` require admin role + MFA server-side.
4. No secrets/API keys in browser code or `NEXT_PUBLIC_` variables.
5. Mass assignment: signup/profile/CSV import cannot set `role`, `isAdmin`, `status`, `employeeId`, `department`, verification fields unless authorised server-side.
6. Auth/session: secure cookie flags, expiry, revocation, disabled-user refusal, logout invalidation.
7. OTP: hashed, expiry, attempt lockout, rate limit, one-open-OTP, never in logs/responses.
8. Passkey/WebAuthn: fresh challenge, origin/RP ID, credential ownership, replay protection.
9. QR verification: forged/expired/revoked/replayed rejected; rate-limited; minimal PII.
10. Attendance: duplicate prevention, thumb-sync replay protection, no spoofing/time tampering.
11. Injection: parameterised queries; search/filters/CSV import-export formula injection checked.
12. File uploads: type/extension/size/content validation, safe storage, never executable, access-controlled.
13. PII/secrets never in logs, errors, analytics, third-party plugins.
14. Rate limit login, OTP, activation, verification, passkey endpoints.
15. No `.env`/secrets in git/history; `.gitignore` correct; `gitleaks` clean including history.
16. Audit trail for admin actions, card issue/revoke, attendance edits; logs PII/secret-free.
17. Argon2id password hashing; RBAC deny-by-default in service layer.

## PRIVACY, TRUST & ACCESSIBILITY GATE

18. Privacy policy, terms, cookie policy; consent banner if non-essential cookies/analytics; essential auth cookies only by default.
19. Data minimisation; justify every personal-data field.
20. Third-party SDKs/plugins listed with data received + why; no PII/secrets/auth code to third parties without approval.
21. Accessibility: alt text, WCAG contrast, keyboard navigation, visible focus, input labels, 200% zoom.
22. Organisation details, support email, grievance contact in footer/policies.
23. Data access/correction/deletion requests; retention periods + legal/college exceptions documented.
24. India DPDP: consent notice, purpose limitation, retention, safeguards, breach process, grievance handling. Policy drafts pending college/legal approval.
25. Licensed fonts/images only; record licence/source.
26. No dark patterns, fake reviews, hidden fees, unsupported claims.
27. Transactional OTP/security email: no unsubscribe. Marketing email only with consent + unsubscribe.
28. Age consent N/A faculty-only; re-check before students/minors. Refund policy N/A unless fees introduced; re-check then.
