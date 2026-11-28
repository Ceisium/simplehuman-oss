-- Simplehuman application data. Auth has a separate migration.

-- No production records or credentials are included.

PRAGMA foreign_keys = ON;

CREATE TABLE "teams" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" REAL NOT NULL
) STRICT;

CREATE INDEX "teams_by_owner" ON "teams" ("owner", "_creationTime");

CREATE TABLE "teamMembers" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "teamId" TEXT NOT NULL,
  "user" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL
) STRICT;

CREATE INDEX "teamMembers_by_team" ON "teamMembers" ("teamId", "_creationTime");

CREATE INDEX "teamMembers_by_user" ON "teamMembers" ("user", "_creationTime");

CREATE INDEX "teamMembers_by_team_user" ON "teamMembers" ("teamId", "user", "_creationTime");

CREATE TABLE "teamInvites" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "teamId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "expiresAt" REAL NOT NULL,
  "revoked" INTEGER NOT NULL CHECK ("revoked" IN (0, 1)),
  "usedBy" TEXT
) STRICT;

CREATE INDEX "teamInvites_by_hash" ON "teamInvites" ("hash", "_creationTime");

CREATE INDEX "teamInvites_by_team" ON "teamInvites" ("teamId", "_creationTime");

CREATE TABLE "teamShares" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "teamId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "authorName" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL CHECK ("content" IS NULL OR json_valid("content")),
  "revision" REAL NOT NULL,
  "createdAt" REAL NOT NULL,
  "updatedAt" REAL NOT NULL,
  "revoked" INTEGER NOT NULL CHECK ("revoked" IN (0, 1))
) STRICT;

CREATE INDEX "teamShares_by_team" ON "teamShares" ("teamId", "_creationTime");

CREATE INDEX "teamShares_by_connection" ON "teamShares" ("connectionId", "_creationTime");

CREATE TABLE "teamComments" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "shareId" TEXT NOT NULL,
  "author" TEXT NOT NULL,
  "authorName" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" REAL NOT NULL
) STRICT;

CREATE INDEX "teamComments_by_share" ON "teamComments" ("shareId", "_creationTime");

CREATE TABLE "connections" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "googleId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tokenCipher" TEXT NOT NULL,
  "scopes" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "lastSync" REAL,
  "historyId" TEXT,
  "refreshUntil" REAL
) STRICT;

CREATE INDEX "connections_by_owner" ON "connections" ("owner", "_creationTime");

CREATE INDEX "connections_by_google" ON "connections" ("googleId", "_creationTime");

CREATE INDEX "connections_by_status" ON "connections" ("status", "_creationTime");

CREATE TABLE "providerLimits" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "scope" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "tokens" REAL NOT NULL,
  "updatedAt" REAL NOT NULL,
  "expiresAt" REAL NOT NULL,
  "pausedUntil" REAL,
  "failures" REAL,
  "failedAt" REAL,
  "leases" TEXT NOT NULL CHECK ("leases" IS NULL OR json_valid("leases"))
) STRICT;

CREATE INDEX "providerLimits_by_scope" ON "providerLimits" ("scope", "_creationTime");

CREATE INDEX "providerLimits_by_expiry" ON "providerLimits" ("expiresAt", "_creationTime");

CREATE TABLE "mailActions" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "plans" TEXT NOT NULL CHECK ("plans" IS NULL OR json_valid("plans")),
  "cursor" REAL NOT NULL,
  "attempts" REAL NOT NULL,
  "nextAt" REAL NOT NULL,
  "createdAt" REAL NOT NULL,
  "expiresAt" REAL NOT NULL,
  "lease" TEXT,
  "leaseUntil" REAL,
  "error" TEXT
) STRICT;

CREATE INDEX "mailActions_by_status" ON "mailActions" ("status", "_creationTime");

CREATE INDEX "mailActions_by_connection" ON "mailActions" ("connectionId", "_creationTime");

CREATE INDEX "mailActions_by_operation" ON "mailActions" ("connectionId", "operationId", "_creationTime");

CREATE INDEX "mailActions_by_state" ON "mailActions" ("connectionId", "status", "_creationTime");

CREATE INDEX "mailActions_by_expiry" ON "mailActions" ("expiresAt", "_creationTime");

CREATE TABLE "oauthStates" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "expiresAt" REAL NOT NULL,
  "expectedEmail" TEXT,
  "calendarConnection" TEXT
) STRICT;

CREATE INDEX "oauthStates_by_hash" ON "oauthStates" ("hash", "_creationTime");

CREATE INDEX "oauthStates_by_expiry" ON "oauthStates" ("expiresAt", "_creationTime");

CREATE INDEX "oauthStates_by_calendar" ON "oauthStates" ("calendarConnection", "_creationTime");

CREATE TABLE "cleanupTasks" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "createdAt" REAL NOT NULL,
  "drain" INTEGER NOT NULL CHECK ("drain" IN (0, 1)),
  "attempts" REAL NOT NULL,
  "retryAt" REAL NOT NULL
) STRICT;

CREATE INDEX "cleanupTasks_by_owner" ON "cleanupTasks" ("owner", "_creationTime");

CREATE INDEX "cleanupTasks_by_connection" ON "cleanupTasks" ("connectionId", "_creationTime");

CREATE INDEX "cleanupTasks_by_retry" ON "cleanupTasks" ("retryAt", "_creationTime");

CREATE TABLE "calendarLocks" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "connectionId" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "expiresAt" REAL NOT NULL
) STRICT;

CREATE INDEX "calendarLocks_by_connection" ON "calendarLocks" ("connectionId", "_creationTime");

CREATE TABLE "bookingLinks" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "location" TEXT NOT NULL,
  "rules" TEXT NOT NULL CHECK ("rules" IS NULL OR json_valid("rules")),
  "active" INTEGER NOT NULL CHECK ("active" IN (0, 1)),
  "createdAt" REAL NOT NULL,
  "expiresAt" REAL NOT NULL,
  "reads" REAL,
  "readWindow" REAL
) STRICT;

CREATE INDEX "bookingLinks_by_hash" ON "bookingLinks" ("hash", "_creationTime");

CREATE INDEX "bookingLinks_by_connection" ON "bookingLinks" ("connectionId", "_creationTime");

CREATE INDEX "bookingLinks_by_expiry" ON "bookingLinks" ("expiresAt", "_creationTime");

CREATE TABLE "bookingRequests" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "connectionId" TEXT NOT NULL,
  "linkId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "guestHash" TEXT NOT NULL,
  "start" TEXT NOT NULL,
  "end" TEXT NOT NULL,
  "createdAt" REAL NOT NULL,
  "expiresAt" REAL NOT NULL,
  "status" TEXT NOT NULL
) STRICT;

CREATE INDEX "bookingRequests_by_link" ON "bookingRequests" ("linkId", "_creationTime");

CREATE INDEX "bookingRequests_by_request" ON "bookingRequests" ("linkId", "requestId", "_creationTime");

CREATE INDEX "bookingRequests_by_connection" ON "bookingRequests" ("connectionId", "_creationTime");

CREATE INDEX "bookingRequests_by_expiry" ON "bookingRequests" ("expiresAt", "_creationTime");

CREATE TABLE "preferences" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "activeAccountId" TEXT,
  "primaryDisconnected" INTEGER CHECK ("primaryDisconnected" IN (0, 1)),
  "settings" TEXT NOT NULL CHECK ("settings" IS NULL OR json_valid("settings")),
  "splits" TEXT NOT NULL CHECK ("splits" IS NULL OR json_valid("splits")),
  "snippets" TEXT NOT NULL CHECK ("snippets" IS NULL OR json_valid("snippets"))
) STRICT;

CREATE INDEX "preferences_by_owner" ON "preferences" ("owner", "_creationTime");

CREATE TABLE "drafts" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "value" TEXT NOT NULL CHECK ("value" IS NULL OR json_valid("value")),
  "revision" REAL NOT NULL,
  "updatedAt" REAL NOT NULL
) STRICT;

CREATE INDEX "drafts_by_connection" ON "drafts" ("connectionId", "_creationTime");

CREATE INDEX "drafts_by_key" ON "drafts" ("connectionId", "externalId", "_creationTime");

CREATE TABLE "jobs" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "dueAt" REAL NOT NULL,
  "subject" TEXT NOT NULL,
  "draft" TEXT CHECK ("draft" IS NULL OR json_valid("draft")),
  "draftHash" TEXT,
  "contentPending" INTEGER CHECK ("contentPending" IN (0, 1)),
  "remindAt" REAL,
  "externalDraftId" TEXT,
  "threadId" TEXT,
  "messageId" TEXT,
  "startedAt" REAL,
  "sentId" TEXT,
  "sentThreadId" TEXT,
  "followupJobId" TEXT,
  "followupError" TEXT,
  "condition" TEXT,
  "baselineMessageId" TEXT,
  "baselineAt" REAL,
  "error" TEXT,
  "checkedAt" REAL,
  "schedulerId" TEXT
) STRICT;

CREATE INDEX "jobs_by_connection" ON "jobs" ("connectionId", "_creationTime");

CREATE INDEX "jobs_by_operation" ON "jobs" ("connectionId", "externalDraftId", "_creationTime");

CREATE INDEX "jobs_by_content" ON "jobs" ("status", "contentPending", "_creationTime");

CREATE INDEX "jobs_by_owner" ON "jobs" ("owner", "_creationTime");

CREATE INDEX "jobs_by_status" ON "jobs" ("status", "_creationTime");

CREATE TABLE "attachments" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "size" REAL NOT NULL,
  "hash" TEXT NOT NULL,
  "ready" INTEGER NOT NULL CHECK ("ready" IN (0, 1)),
  "deleteAfter" REAL,
  "gcAfter" REAL,
  "createdAt" REAL NOT NULL
) STRICT;

CREATE INDEX "attachments_by_connection_hash" ON "attachments" ("connectionId", "hash", "_creationTime");

CREATE INDEX "attachments_by_gc" ON "attachments" ("gcAfter", "_creationTime");

CREATE TABLE "mailListCache" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "historyId" TEXT NOT NULL,
  "value" TEXT NOT NULL CHECK ("value" IS NULL OR json_valid("value")),
  "expiresAt" REAL NOT NULL
) STRICT;

CREATE INDEX "mailListCache_by_key" ON "mailListCache" ("connectionId", "key", "_creationTime");

CREATE INDEX "mailListCache_by_expiry" ON "mailListCache" ("expiresAt", "_creationTime");

CREATE TABLE "threads" (
  "_id" TEXT PRIMARY KEY NOT NULL,
  "_creationTime" REAL NOT NULL,
  "owner" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "sender" TEXT NOT NULL,
  "snippet" TEXT NOT NULL,
  "labels" TEXT NOT NULL CHECK ("labels" IS NULL OR json_valid("labels")),
  "date" REAL NOT NULL,
  "openedAt" REAL,
  "muted" INTEGER CHECK ("muted" IN (0, 1))
) STRICT;

CREATE INDEX "threads_by_key" ON "threads" ("connectionId", "threadId", "_creationTime");

CREATE INDEX "threads_by_connection" ON "threads" ("connectionId", "_creationTime");

CREATE INDEX "threads_by_recent" ON "threads" ("connectionId", "openedAt", "_creationTime");

CREATE UNIQUE INDEX "preferences_unique" ON "preferences" ("owner");

CREATE UNIQUE INDEX "drafts_unique" ON "drafts" ("connectionId", "externalId");

CREATE UNIQUE INDEX "threads_unique" ON "threads" ("connectionId", "threadId");

CREATE UNIQUE INDEX "mailListCache_unique" ON "mailListCache" ("connectionId", "key");

CREATE UNIQUE INDEX "mailActions_unique" ON "mailActions" ("connectionId", "operationId");

CREATE UNIQUE INDEX "oauthStates_unique" ON "oauthStates" ("hash");

CREATE UNIQUE INDEX "providerLimits_unique" ON "providerLimits" ("scope");

CREATE UNIQUE INDEX "calendarLocks_unique" ON "calendarLocks" ("connectionId");

CREATE UNIQUE INDEX "teamMembers_unique" ON "teamMembers" ("teamId", "user");

CREATE UNIQUE INDEX "teamInvites_unique" ON "teamInvites" ("hash");

CREATE UNIQUE INDEX "bookingLinks_unique" ON "bookingLinks" ("hash");

CREATE UNIQUE INDEX "bookingRequests_unique" ON "bookingRequests" ("linkId", "requestId");

CREATE UNIQUE INDEX "connections_id_owner" ON "connections" ("_id", "owner");
