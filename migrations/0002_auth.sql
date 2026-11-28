-- Better Auth 1.6.26, without the Convex JWT plugin.
-- Existing source user IDs must be retained during the later data import.
CREATE TABLE "user" (
  "id" TEXT PRIMARY KEY NOT NULL, "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE, "emailVerified" INTEGER NOT NULL CHECK ("emailVerified" IN (0, 1)),
  "image" TEXT, "createdAt" INTEGER NOT NULL, "updatedAt" INTEGER NOT NULL
) STRICT;
CREATE TABLE "session" (
  "id" TEXT PRIMARY KEY NOT NULL, "token" TEXT NOT NULL UNIQUE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "expiresAt" INTEGER NOT NULL, "createdAt" INTEGER NOT NULL, "updatedAt" INTEGER NOT NULL,
  "ipAddress" TEXT, "userAgent" TEXT
) STRICT;
CREATE INDEX "session_userId" ON "session" ("userId");
CREATE TABLE "account" (
  "id" TEXT PRIMARY KEY NOT NULL, "accountId" TEXT NOT NULL, "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "accessToken" TEXT, "refreshToken" TEXT, "idToken" TEXT,
  "accessTokenExpiresAt" INTEGER, "refreshTokenExpiresAt" INTEGER,
  "scope" TEXT, "password" TEXT, "createdAt" INTEGER NOT NULL, "updatedAt" INTEGER NOT NULL
) STRICT;
CREATE INDEX "account_userId" ON "account" ("userId");
CREATE TABLE "verification" (
  "id" TEXT PRIMARY KEY NOT NULL, "identifier" TEXT NOT NULL, "value" TEXT NOT NULL,
  "expiresAt" INTEGER NOT NULL, "createdAt" INTEGER NOT NULL, "updatedAt" INTEGER NOT NULL
) STRICT;
CREATE INDEX "verification_identifier" ON "verification" ("identifier");
CREATE TABLE "rateLimit" (
  "id" TEXT PRIMARY KEY NOT NULL, "key" TEXT NOT NULL UNIQUE,
  "count" INTEGER NOT NULL, "lastRequest" INTEGER NOT NULL
) STRICT;
