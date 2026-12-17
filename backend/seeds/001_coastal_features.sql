-- ---------------------------------------------------------------------------
-- Seed: reference points along the Indian coastline.
--
-- Coordinates are approximate (rounded to ~100 m) and are intended as demo
-- reference points for Phase 1 only. Replace with authoritative datasets
-- (Ministry of Ports / CMFRI harbour registry) before any operational use.
--
-- Idempotent: safe to run repeatedly.
-- ---------------------------------------------------------------------------

INSERT INTO coastal_features (name, state, kind, geom)
VALUES
  -- Major ports ------------------------------------------------------------
  ('Deendayal Port (Kandla)',        'Gujarat',             'major_port',      ST_SetSRID(ST_MakePoint(70.2167, 23.0333), 4326)::geography),
  ('Mundra Port',                    'Gujarat',             'major_port',      ST_SetSRID(ST_MakePoint(69.7050, 22.8390), 4326)::geography),
  ('Jawaharlal Nehru Port',          'Maharashtra',         'major_port',      ST_SetSRID(ST_MakePoint(72.9480, 18.9490), 4326)::geography),
  ('Mumbai Port',                    'Maharashtra',         'major_port',      ST_SetSRID(ST_MakePoint(72.8440, 18.9220), 4326)::geography),
  ('Mormugao Port',                  'Goa',                 'major_port',      ST_SetSRID(ST_MakePoint(73.8020, 15.4040), 4326)::geography),
  ('New Mangalore Port',             'Karnataka',           'major_port',      ST_SetSRID(ST_MakePoint(74.8070, 12.9200), 4326)::geography),
  ('Cochin Port',                    'Kerala',              'major_port',      ST_SetSRID(ST_MakePoint(76.2670, 9.9667),  4326)::geography),
  ('V.O. Chidambaranar Port',        'Tamil Nadu',          'major_port',      ST_SetSRID(ST_MakePoint(78.1348, 8.7642),  4326)::geography),
  ('Chennai Port',                   'Tamil Nadu',          'major_port',      ST_SetSRID(ST_MakePoint(80.2990, 13.1000), 4326)::geography),
  ('Kamarajar Port (Ennore)',        'Tamil Nadu',          'major_port',      ST_SetSRID(ST_MakePoint(80.3310, 13.2570), 4326)::geography),
  ('Visakhapatnam Port',             'Andhra Pradesh',      'major_port',      ST_SetSRID(ST_MakePoint(83.2850, 17.6868), 4326)::geography),
  ('Paradip Port',                   'Odisha',              'major_port',      ST_SetSRID(ST_MakePoint(86.6753, 20.2648), 4326)::geography),
  ('Syama Prasad Mookerjee Port',    'West Bengal',         'major_port',      ST_SetSRID(ST_MakePoint(88.0833, 22.0333), 4326)::geography),
  ('Port Blair Port',                'Andaman and Nicobar', 'major_port',      ST_SetSRID(ST_MakePoint(92.7378, 11.6683), 4326)::geography),

  -- Fishing harbours --------------------------------------------------------
  ('Veraval Fishing Harbour',        'Gujarat',             'fishing_harbour', ST_SetSRID(ST_MakePoint(70.3667, 20.9000), 4326)::geography),
  ('Porbandar Fishing Harbour',      'Gujarat',             'fishing_harbour', ST_SetSRID(ST_MakePoint(69.6080, 21.6400), 4326)::geography),
  ('Sassoon Dock',                   'Maharashtra',         'fishing_harbour', ST_SetSRID(ST_MakePoint(72.8330, 18.9180), 4326)::geography),
  ('Mirkarwada Fishing Harbour',     'Maharashtra',         'fishing_harbour', ST_SetSRID(ST_MakePoint(73.2900, 16.9900), 4326)::geography),
  ('Malpe Fishing Harbour',          'Karnataka',           'fishing_harbour', ST_SetSRID(ST_MakePoint(74.7030, 13.3500), 4326)::geography),
  ('Vizhinjam Fishing Harbour',      'Kerala',              'fishing_harbour', ST_SetSRID(ST_MakePoint(76.9900, 8.3800),  4326)::geography),
  ('Munambam Fishing Harbour',       'Kerala',              'fishing_harbour', ST_SetSRID(ST_MakePoint(76.1800, 10.1800), 4326)::geography),
  ('Kasimedu Fishing Harbour',       'Tamil Nadu',          'fishing_harbour', ST_SetSRID(ST_MakePoint(80.2950, 13.1200), 4326)::geography),
  ('Nagapattinam Fishing Harbour',   'Tamil Nadu',          'fishing_harbour', ST_SetSRID(ST_MakePoint(79.8470, 10.7660), 4326)::geography),
  ('Kakinada Fishing Harbour',       'Andhra Pradesh',      'fishing_harbour', ST_SetSRID(ST_MakePoint(82.2500, 16.9330), 4326)::geography),
  ('Digha Mohana',                   'West Bengal',         'fishing_harbour', ST_SetSRID(ST_MakePoint(87.5090, 21.6270), 4326)::geography),

  -- Landing centres ---------------------------------------------------------
  ('Beypore Landing Centre',         'Kerala',              'landing_centre',  ST_SetSRID(ST_MakePoint(75.8000, 11.1700), 4326)::geography),
  ('Karaikal Landing Centre',        'Puducherry',          'landing_centre',  ST_SetSRID(ST_MakePoint(79.8400, 10.9200), 4326)::geography),
  ('Gopalpur Landing Centre',        'Odisha',              'landing_centre',  ST_SetSRID(ST_MakePoint(84.9100, 19.2600), 4326)::geography),
  ('Puri Landing Centre',            'Odisha',              'landing_centre',  ST_SetSRID(ST_MakePoint(85.8300, 19.8000), 4326)::geography),
  ('Chilika Mouth Landing Centre',   'Odisha',              'landing_centre',  ST_SetSRID(ST_MakePoint(85.0900, 19.6700), 4326)::geography)
ON CONFLICT (name, state) DO UPDATE
  SET kind = EXCLUDED.kind,
      geom = EXCLUDED.geom;
