ALTER TABLE `executor`
  ADD COLUMN `last_connect_hostname` VARCHAR(128) DEFAULT NULL
    COMMENT 'Hostname self-reported by the client at the last successful WebSocket connect (NULL if an old client did not report it)' AFTER `last_connect_ip`;
