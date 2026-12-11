-- Événements anonymes de NovaTranscription : aucun identifiant, aucune adresse IP,
-- jamais d'audio ni de texte. Une ligne = un événement.
CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,          -- horodatage (ms, UTC)
  day       TEXT    NOT NULL,          -- AAAA-MM-JJ (UTC), pour les regroupements par jour
  type      TEXT    NOT NULL,          -- visit, first_visit, app_first_open, appinstalled, ...
  platform  TEXT,                      -- android | ios | desktop
  browser   TEXT,                      -- chrome | safari | firefox | edge | samsung | autre
  country   TEXT,                      -- code pays (déduit par Cloudflare, IP non conservée)
  standalone INTEGER,                  -- 1 si ouvert comme app installée
  model     TEXT,                      -- base | small | turbo (transcriptions)
  audio_sec INTEGER                    -- durée d'audio arrondie à 10 s (transcriptions)
);
CREATE INDEX IF NOT EXISTS idx_events_type_day ON events (type, day);
CREATE INDEX IF NOT EXISTS idx_events_day ON events (day);
