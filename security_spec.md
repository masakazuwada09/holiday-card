# Holiday Card Wall — Security Specification

## 1. Data Invariants
- All collections are **default-deny** (`match /{document=**} { allow read, write: if false; }`).
- Only authenticated users with verified emails (`request.auth != null && request.auth.token.email_verified == true`) may read or write their own profile and cards.
- **PII Isolation**: `/users/{userId}` stores `email`, so `get`, `create`, and `update` are strictly restricted to `request.auth.uid == userId`. Collection `list` on `/users` and `delete` on `/users/{userId}` are denied.
- **Master Gate**: `/users/{userId}/cards/{cardId}` requires the parent `/users/{userId}` document to exist on `create` and enforces `userId == request.auth.uid` plus `resource.data.ownerId == request.auth.uid` on `get`, `list`, `update`, and `delete`.
- **No Shadow Fields**: Strict `keys().hasAll(...) && keys().hasOnly(...)` on `create`, and `affectedKeys().hasOnly(...)` on `update`.
- **Immutability**: `uid`, `ownerId`, and `createdAt` cannot change after creation.
- **Temporal Integrity**: `createdAt == request.time` on `create`; `updatedAt == request.time` on `create` and `update`.
- **No Base64 Blobs**: Card documents store structured metadata only (`tpl`, `to`, `msg`, `from`, `hasPhoto`) with strict `maxLength` bounds matching the UI.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated read** of `/users/alice` -> DENIED
2. **Cross-user PII read** (`bob` reading `/users/alice`) -> DENIED
3. **Unverified email write** (`email_verified: false` writing `/users/alice`) -> DENIED
4. **Shadow field injection** on user profile (`{ uid, displayName, email, createdAt, updatedAt, isAdmin: true }`) -> DENIED
5. **Identity spoofing** on card create (`ownerId: "alice"` while signed in as `bob`) -> DENIED
6. **Orphaned card create** (parent `/users/alice` does not exist) -> DENIED
7. **Invalid template enum** (`tpl: "valentines"`) -> DENIED
8. **Oversized message** (`msg` of length 501 or empty string `""`) -> DENIED
9. **Oversized ID poisoning** (`cardId` containing spaces/symbols or > 128 chars) -> DENIED
10. **Immutable owner tampering** on card update (changing `ownerId` or `createdAt`) -> DENIED
11. **Client timestamp forgery** (`createdAt: new Date(0)` instead of `request.time`) -> DENIED
12. **Cross-user card list/query** (`bob` listing `/users/alice/cards`) -> DENIED
