-- The latest readings each server's agent sends every two minutes: CPU, memory, disk, the containers using the most,
-- Docker's disk use, and every database's size (with preview size-limit state). Only the latest is kept.
ALTER TABLE servers ADD COLUMN metrics jsonb,
                    ADD COLUMN metrics_at timestamptz,
                    ADD CONSTRAINT servers_metrics_size CHECK (metrics IS NULL OR octet_length(metrics::text) <= 262144);
