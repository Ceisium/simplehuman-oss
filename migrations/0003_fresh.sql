CREATE TABLE fresh_workspaces (owner TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value))) STRICT;
CREATE TABLE fresh_oauth (hash TEXT PRIMARY KEY NOT NULL,owner TEXT NOT NULL,nonce TEXT NOT NULL,verifier TEXT NOT NULL,expectedEmail TEXT,calendarAccount TEXT,expires INTEGER NOT NULL) STRICT;
CREATE INDEX fresh_oauth_expiry ON fresh_oauth(expires);
CREATE TABLE fresh_links (hash TEXT PRIMARY KEY NOT NULL,owner TEXT NOT NULL,value TEXT NOT NULL CHECK(json_valid(value)),active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE fresh_collaboration (id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL CHECK(json_valid(value))) STRICT;
