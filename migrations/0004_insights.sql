-- AI insights per thread (category, needs action, labels). Rule results are
-- computed on demand and never stored. Rows hold no message bodies.
CREATE TABLE insights (owner TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), at INTEGER NOT NULL, PRIMARY KEY (owner, key)) STRICT;
CREATE INDEX insights_age ON insights(owner, at);
