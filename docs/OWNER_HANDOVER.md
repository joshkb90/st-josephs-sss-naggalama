# Initial Owner Bootstrap and Ownership Handover

The platform has exactly three active roles: `owner`, `admin`, and `editor`.
`super_admin`, `teacher`, and `viewer` are legacy values and do not authorize
access. Do not copy those values into new Firebase claims or profiles.

## Create the first Owner

Bootstrap is a local, one-time administrative operation. There is no public
registration or HTTP bootstrap endpoint.

1. Confirm with the school which Firebase project is authoritative. Do not
   proceed against a production project without explicit school approval.
2. In Firebase Console, open **Authentication → Sign-in method** and enable
   **Email/Password**. Do not enable public self-registration in the portal.
3. Open **Authentication → Users → Add user**. Create the first Owner's
   account using the school's approved email address and a unique password
   delivered securely to that person. Do not share the password in repository
   files, chat, shell history or this document.
4. Copy the new account's Firebase **UID** from the Users list. The account
   must exist and be enabled before bootstrap. The CLI will not create or
   delete Authentication accounts.
5. On an authorized local workstation, install the repository dependencies.
   Obtain a short-lived or tightly controlled service-account credential from
   the school's approved secret manager. The account needs Firestore data
   access and Firebase Authentication Admin access to read the selected
   account and set its custom claim. Set `FIREBASE_PROJECT_ID` to the verified
   target and set `BOOTSTRAP_CONFIRM_PROJECT_ID` to the same project ID as an
   independent confirmation. The CLI refuses to proceed if they differ.
   Provide these only as process environment variables through the approved
   secure method:
   `FIREBASE_PROJECT_ID`, `BOOTSTRAP_CONFIRM_PROJECT_ID`, `FIREBASE_API_KEY`,
   `FIREBASE_SERVICE_ACCOUNT_EMAIL`,
   `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`, and `BOOTSTRAP_OWNER_UID`.
6. From the repository root, run:

   ```powershell
   node scripts/bootstrap-admin.mjs
   ```

   The command looks up the existing UID, then transactionally verifies that
   neither an Owner nor the permanent `platform_state/owner_bootstrap` marker
   exists. It creates the active Owner profile, singleton
   `platform_state/ownership` record, permanent bootstrap marker and immutable
   audit event, and assigns the `owner` custom claim. The transaction prevents
   concurrent first bootstrap attempts. A successful marker permanently
   closes the initial bootstrap path; ownership changes must use handover.
7. Confirm the command reports the expected UID and success. Clear the
   process environment values and remove any temporary local key material
   according to the school's credential-handling policy. Never commit them.
8. Have the Owner sign in to the portal and verify access only after the
   account, claim, profile and ownership record all agree.

If bootstrap fails, do not manually edit Firestore claims or try to bypass the
marker. Inspect the error with the authorized Firebase administrator and
reconcile any partial Auth claim before retrying. The script restores prior
claims only when it confirms the Firestore transaction did not commit. If the
commit outcome cannot be verified, it keeps the staged claim; that claim alone
cannot grant Owner access without the matching profile and ownership record.
Check the permanent marker and records with the authorized administrator
before retrying.

## Transfer ownership to an Administrator

1. The current Owner opens **Staff Management** and selects an existing active
   Administrator as recipient. Editors, inactive accounts, and newly
   self-registered accounts are not eligible.
2. Enter the current password and type exactly
   `INITIATE OWNERSHIP TRANSFER`. Firebase reauthentication must be less than
   five minutes old. The Worker records a pending transfer that expires after
   ten minutes.
3. Review the recipient and expiry shown by the portal. Enter the password
   again and type exactly `COMPLETE OWNERSHIP TRANSFER`.
4. The Worker uses a Firestore transaction to re-check the current singleton
   Owner, exactly-one-Owner invariant, active recipient profile and pending
   transfer. It grants the recipient's Owner claim before committing the
   profile/state swap; that claim alone cannot authorize the recipient while
   their profile remains Administrator. The transaction changes the recipient
   to Owner, changes the initiating Owner to Administrator, increments the
   ownership version, completes the transfer and writes the audit event.
5. After commit, the Worker changes the previous Owner's Auth claim to
   Administrator and records claim synchronization. The previous Owner's
   stale Owner token is denied by the profile/ownership-state checks even
   before token refresh. The new Owner should sign in or refresh their token.
6. If the previous claim synchronization fails, the new Owner signs in,
   returns to **Staff Management**, checks the recorded repair status, then
   enters the password and types exactly `REPAIR OWNERSHIP CLAIMS`. The repair
   path is idempotent and only affects the prior Owner recorded in the
   completed transfer.

Normal staff update/invite routes cannot assign or change the Owner role.
There is never more than one active Owner after a committed transfer, and a
failed or concurrent transaction leaves the previous Owner authoritative.
Keep the previous Owner active as an Administrator unless the school
subsequently changes that account through the normal staff workflow.

## Verification limits

The Auth custom-claim service and Firestore do not provide a shared atomic
transaction. The Worker uses a staged claim update, a conditional Firestore
transaction, ownership-state checks, and a retryable claim-repair marker to
fail closed around this boundary. This repository's tests are not a substitute
for an authorized signed-in test against the school's Firebase project. Do not
claim production readiness until the Firestore Emulator rules and the complete
bootstrap/handover flows have been verified with school authorization.
