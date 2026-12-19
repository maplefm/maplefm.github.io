-- MapleFM canonical game database, schema v0.1 (Development Cycle 3, offline foundation).
-- One SQLite file built by build.py from git-tracked source snapshots. Append-only facts: a change never
-- overwrites a value, it adds a new fact that supersedes the old one, so the current view and the history are
-- both kept. Nothing here is published; the site still reads its existing JSON files.

PRAGMA foreign_keys = ON;

-- Where a fact came from. lineage_root groups sources that repeat the same original claim, so two sources with
-- the same root never count as independent corroboration.
CREATE TABLE source (
  source_id     TEXT PRIMARY KEY,            -- e.g. 'io-mcw', 'wiki-cargo-2026-11-29'
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL,               -- official | game-data | wiki | client-reading | scanner | derived | model | measurement
  approval      TEXT NOT NULL,               -- approved | approved-exception | pending | research-only | prohibited-lineage
  lineage_root  TEXT NOT NULL,
  url           TEXT,
  licence       TEXT,
  snapshot      TEXT,                        -- the file or response snapshot the build read, with its date
  notes         TEXT,
  registry_id   TEXT,                        -- thread 05's source registry id (sources.json), when one matches
  public_ok     INTEGER NOT NULL DEFAULT 0,  -- 1: values may reach the public layer (layer 4); 0: private research only
  attribution   TEXT                         -- credit a public page must show when it uses this source's values
);

-- LAYER 1: source evidence. One row per input the build or the pipeline read (a file, a data set, a dump), with its
-- hash, so every fact can be traced to the exact bytes it came from. Raw contents of private inputs stay in private
-- storage (storage = 'private-cache'); only the reference and hash are here.
CREATE TABLE observation (
  obs_id        INTEGER PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES source(source_id),
  locator       TEXT NOT NULL,               -- 'snapshot/world.json', 'wz:classic-1.1.0.0-20261217/Mob/0000100.img.json'
  game_version  TEXT,
  acquired_at   TEXT NOT NULL,
  sha256        TEXT,
  bytes         INTEGER,
  method        TEXT NOT NULL,               -- repo-file-copy | http-fetch | client-dump | manual-capture | measurement
  storage       TEXT NOT NULL,               -- public-repo | private-cache | project-files
  usage         TEXT NOT NULL                -- public | internal
);

-- Game versions and data-set versions. A data set (maplestory.io "MCW 1.2", a wiki copy) is tied to the newest
-- game patch it is known to include; facts carry the data-set label they were read from.
CREATE TABLE game_version (
  version       TEXT PRIMARY KEY,            -- '3.0.0', 'io:MCW-1.2', 'wiki:2026-11-29'
  kind          TEXT NOT NULL,               -- patch | dataset
  released      TEXT,                        -- ISO date
  covers_patch  TEXT,                        -- newest patch this data set is known to include (NULL = unknown)
  notes         TEXT
);

CREATE TABLE entity (
  entity_id     TEXT PRIMARY KEY,            -- '<type>:<game id>' or '<type>:cfm-<slug>' when no game id is known
  type          TEXT NOT NULL,               -- item | map | region | mob | npc | shop | class | skill | quest | transport | recipe
  game_id       INTEGER,                     -- NULL when no approved source gives one
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'current',  -- current | removed | unreleased | provisional
  first_seen    TEXT,                        -- game or data version
  notes         TEXT
);
CREATE INDEX entity_type ON entity(type);
CREATE INDEX entity_name ON entity(name);

-- The confidence vocabulary (owner directive, Dec 19 2026). rank orders how much a value can be relied on; it is
-- used for inheritance (a calculation is never more certain than its weakest input).
CREATE TABLE confidence_class (
  confidence    TEXT PRIMARY KEY,
  rank          INTEGER NOT NULL,
  meaning       TEXT NOT NULL
);

-- One row per attribute value per source per version. Never updated in place except status/superseded_by.
CREATE TABLE fact (
  fact_id       INTEGER PRIMARY KEY,
  entity_id     TEXT NOT NULL REFERENCES entity(entity_id),
  attr          TEXT NOT NULL,               -- 'hp', 'npc_price', 'skill.d' (per-level array) ...
  value_json    TEXT,                        -- JSON; NULL only with confidence UNKNOWN
  unit          TEXT,
  source_id     TEXT NOT NULL REFERENCES source(source_id),
  game_version  TEXT NOT NULL REFERENCES game_version(version),
  acquired_at   TEXT NOT NULL,               -- when the source snapshot was taken
  verified_at   TEXT,                        -- when it was last checked against its source
  confidence    TEXT NOT NULL REFERENCES confidence_class(confidence),
  method        TEXT NOT NULL,               -- read-game-data | read-wiki | read-patch-notes | client-reading | derived | calculated | carried-over
  status        TEXT NOT NULL DEFAULT 'current',  -- current | superseded | quarantined | retracted
  supersedes    INTEGER REFERENCES fact(fact_id),
  superseded_by INTEGER REFERENCES fact(fact_id),
  version_status TEXT,                       -- current-version | carried-forward (read before the newest patch, no announced change)
  flags         TEXT,                        -- JSON list, e.g. ["lineage-uncertain","zero-may-mean-missing"]
  note          TEXT,
  evidence_id   INTEGER REFERENCES observation(obs_id)   -- layer 1 row this value was read from
);
CREATE INDEX fact_entity ON fact(entity_id, attr);
CREATE INDEX fact_status ON fact(status);

-- Typed edges between entities, with the same provenance fields as facts.
CREATE TABLE relation (
  rel_id        INTEGER PRIMARY KEY,
  type          TEXT NOT NULL,               -- spawns_on | drops | portal | npc_on | sells | in_region | teaches | advances_to
                                             -- | quest_starts_at | quest_requires_item | quest_requires_kill | quest_rewards
                                             -- | quest_prerequisite | recipe_makes | recipe_uses | transport | uses_ammo
  src           TEXT NOT NULL REFERENCES entity(entity_id),
  dst           TEXT NOT NULL REFERENCES entity(entity_id),
  props_json    TEXT,                        -- e.g. {"count":6} {"rate_pct":2.7} {"price":50} {"kind":"walking"}
  source_id     TEXT NOT NULL REFERENCES source(source_id),
  game_version  TEXT NOT NULL REFERENCES game_version(version),
  acquired_at   TEXT NOT NULL,
  confidence    TEXT NOT NULL REFERENCES confidence_class(confidence),
  status        TEXT NOT NULL DEFAULT 'current',
  supersedes    INTEGER REFERENCES relation(rel_id),
  flags         TEXT,
  note          TEXT,
  evidence_id   INTEGER REFERENCES observation(obs_id)
);
CREATE INDEX rel_src ON relation(src, type);
CREATE INDEX rel_dst ON relation(dst, type);

-- Two or more current facts (or relations) that disagree. Nothing picks a winner silently: the current view shows
-- CONFLICTING until a person or a documented rule resolves it.
CREATE TABLE conflict (
  conflict_id   INTEGER PRIMARY KEY,
  entity_id     TEXT NOT NULL REFERENCES entity(entity_id),
  attr          TEXT NOT NULL,
  fact_ids      TEXT NOT NULL,               -- JSON list of fact or relation ids ("r123" for relations)
  values_json   TEXT NOT NULL,               -- JSON list of the disagreeing values, same order
  independent   INTEGER NOT NULL,            -- 1 when the sources have different lineage roots
  impact        TEXT,                        -- JSON: dependent features (from deps.py)
  status        TEXT NOT NULL DEFAULT 'open',  -- open | resolved | accepted-difference
  resolution    TEXT,
  detected_at   TEXT NOT NULL
);

-- Changes held back by the patch pipeline (or by a person) until checked.
CREATE TABLE quarantine (
  q_id          INTEGER PRIMARY KEY,
  fact_id       INTEGER REFERENCES fact(fact_id),
  rel_id        INTEGER REFERENCES relation(rel_id),
  reason        TEXT NOT NULL,
  patch         TEXT,
  created_at    TEXT NOT NULL,
  released_at   TEXT,
  decision      TEXT                         -- accepted | rejected
);

CREATE TABLE build_info (k TEXT PRIMARY KEY, v TEXT);

-- The current view: the newest current fact per entity/attribute, CONFLICTING where an open conflict exists.
CREATE VIEW current_fact AS
SELECT f.entity_id, f.attr, f.value_json, f.unit, f.source_id, f.game_version, f.acquired_at, f.verified_at,
       CASE WHEN EXISTS (SELECT 1 FROM conflict c WHERE c.entity_id = f.entity_id AND c.attr = f.attr AND c.status = 'open')
            THEN 'CONFLICTING' ELSE f.confidence END AS confidence,
       f.method, f.version_status, f.flags, f.fact_id
FROM fact f
WHERE f.status = 'current';

-- LAYER 3: validated game knowledge. One best-supported value per entity and attribute, chosen by validate.py's
-- documented rules from the layer 2 facts. Alternatives are kept, never dropped. Rebuilt from layer 2 at any time.
CREATE TABLE validated (
  entity_id     TEXT NOT NULL REFERENCES entity(entity_id),
  attr          TEXT NOT NULL,
  value_json    TEXT,
  confidence    TEXT NOT NULL,
  chosen_fact   INTEGER REFERENCES fact(fact_id),
  source_id     TEXT,
  game_version  TEXT,
  rule          TEXT NOT NULL,               -- why this value: 'only-candidate', 'higher-confidence', 'newer-version', ...
  alternatives  TEXT,                        -- JSON list of {fact, v, src, ver, conf} that were not chosen
  public_fact   INTEGER REFERENCES fact(fact_id),   -- best candidate from a public_ok source (layer 4 uses this one)
  public_note   TEXT,                        -- 'newer-private-evidence-differs' when a private value disagrees
  PRIMARY KEY (entity_id, attr)
);
