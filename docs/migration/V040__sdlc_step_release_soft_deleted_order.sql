-- Fix: after an SDLC step is soft-deleted it still occupies its positive order in the unique key
-- uk_sdlc_order(tenant_id, sdlc_id, step_order), so adding another step hits a unique-key conflict
-- and reports a 10000 internal system error.
--
-- New convention: on soft delete, set step_order to -id to release the positive order (see SdlcStepDao.xml softDelete/deleteAllBySdlc).
-- This migration clears the order placeholders of legacy soft-deleted rows and stays compatible with the production unique key (uk_sdlc_order does not include is_deleted and remains unchanged).
UPDATE `sdlc_step` SET `step_order` = -`id` WHERE `is_deleted` = 1 AND `step_order` > 0;
