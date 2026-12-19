-- A remote video can back only one order on the same connection, including manual recovery.
CREATE UNIQUE INDEX jobs_metered_video_remote ON jobs(connection_id, remote_id)
  WHERE kind='video' AND remote_id IS NOT NULL AND input->'deliveryPrice'->>'field'='seconds';
