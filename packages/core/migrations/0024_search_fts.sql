CREATE VIRTUAL TABLE `search_fts` USING fts5(`entity_type` UNINDEXED, `entity_id` UNINDEXED, `title`, `at` UNINDEXED, `body`);
--> statement-breakpoint
-- Backfill: index every row the corpus covers, in the same shape the triggers write.
INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
SELECT 'signal', `id`,
	COALESCE(NULLIF(`subject`, ''), `sender`),
	`received_at`,
	`sender` || char(10) || COALESCE(`subject`, '') || char(10) || COALESCE(`transformed_summary`, '') || char(10) || `body`
FROM `signals`;
--> statement-breakpoint
INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
SELECT 'goal', `id`, `title`, `updated_at`,
	`title` || char(10) || `body` || char(10) || COALESCE(`next_action`, '')
FROM `thoughts`;
--> statement-breakpoint
INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
SELECT 'direction', `id`, `name`, `updated_at`,
	`name` || char(10) || `standard` || char(10) || COALESCE(`match_prompt`, '') || char(10) || COALESCE(`response_prompt`, '') || char(10) || COALESCE(`transform_prompt`, '')
FROM `directions`;
--> statement-breakpoint
INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
SELECT 'question', `id`, `text`, `created_at`, `text`
FROM `goal_questions`;
--> statement-breakpoint
INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
SELECT 'action', `id`, `kind`, `created_at`, `payload`
FROM `actions`;
--> statement-breakpoint
INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
SELECT 'note', `id`, substr(json_extract(`payload`, '$.text'), 1, 80), `at`, json_extract(`payload`, '$.text')
FROM `events`
WHERE `kind` = 'journal.note';
--> statement-breakpoint
-- Sync triggers: the index follows the source tables wherever they are written.
-- UPDATE OF lists keep writes that cannot change the index (focus toggles,
-- updated_at bumps that are not searchable, status flips) from reindexing.
CREATE TRIGGER `search_fts_signals_ai` AFTER INSERT ON `signals` BEGIN
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('signal', NEW.`id`, COALESCE(NULLIF(NEW.`subject`, ''), NEW.`sender`), NEW.`received_at`,
		NEW.`sender` || char(10) || COALESCE(NEW.`subject`, '') || char(10) || COALESCE(NEW.`transformed_summary`, '') || char(10) || NEW.`body`);
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_signals_ad` AFTER DELETE ON `signals` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'signal' AND `entity_id` = OLD.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_signals_au` AFTER UPDATE OF `sender`, `subject`, `transformed_summary`, `body`, `received_at` ON `signals` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'signal' AND `entity_id` = OLD.`id`;
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('signal', NEW.`id`, COALESCE(NULLIF(NEW.`subject`, ''), NEW.`sender`), NEW.`received_at`,
		NEW.`sender` || char(10) || COALESCE(NEW.`subject`, '') || char(10) || COALESCE(NEW.`transformed_summary`, '') || char(10) || NEW.`body`);
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_thoughts_ai` AFTER INSERT ON `thoughts` BEGIN
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('goal', NEW.`id`, NEW.`title`, NEW.`updated_at`,
		NEW.`title` || char(10) || NEW.`body` || char(10) || COALESCE(NEW.`next_action`, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_thoughts_ad` AFTER DELETE ON `thoughts` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'goal' AND `entity_id` = OLD.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_thoughts_au` AFTER UPDATE OF `title`, `body`, `next_action`, `updated_at` ON `thoughts` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'goal' AND `entity_id` = OLD.`id`;
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('goal', NEW.`id`, NEW.`title`, NEW.`updated_at`,
		NEW.`title` || char(10) || NEW.`body` || char(10) || COALESCE(NEW.`next_action`, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_directions_ai` AFTER INSERT ON `directions` BEGIN
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('direction', NEW.`id`, NEW.`name`, NEW.`updated_at`,
		NEW.`name` || char(10) || NEW.`standard` || char(10) || COALESCE(NEW.`match_prompt`, '') || char(10) || COALESCE(NEW.`response_prompt`, '') || char(10) || COALESCE(NEW.`transform_prompt`, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_directions_ad` AFTER DELETE ON `directions` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'direction' AND `entity_id` = OLD.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_directions_au` AFTER UPDATE OF `name`, `standard`, `match_prompt`, `response_prompt`, `transform_prompt`, `updated_at` ON `directions` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'direction' AND `entity_id` = OLD.`id`;
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('direction', NEW.`id`, NEW.`name`, NEW.`updated_at`,
		NEW.`name` || char(10) || NEW.`standard` || char(10) || COALESCE(NEW.`match_prompt`, '') || char(10) || COALESCE(NEW.`response_prompt`, '') || char(10) || COALESCE(NEW.`transform_prompt`, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_questions_ai` AFTER INSERT ON `goal_questions` BEGIN
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('question', NEW.`id`, NEW.`text`, NEW.`created_at`, NEW.`text`);
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_questions_ad` AFTER DELETE ON `goal_questions` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'question' AND `entity_id` = OLD.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_questions_au` AFTER UPDATE OF `text`, `created_at` ON `goal_questions` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'question' AND `entity_id` = OLD.`id`;
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('question', NEW.`id`, NEW.`text`, NEW.`created_at`, NEW.`text`);
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_actions_ai` AFTER INSERT ON `actions` BEGIN
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('action', NEW.`id`, NEW.`kind`, NEW.`created_at`, NEW.`payload`);
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_actions_ad` AFTER DELETE ON `actions` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'action' AND `entity_id` = OLD.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_actions_au` AFTER UPDATE OF `kind`, `payload`, `created_at` ON `actions` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'action' AND `entity_id` = OLD.`id`;
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('action', NEW.`id`, NEW.`kind`, NEW.`created_at`, NEW.`payload`);
END;
--> statement-breakpoint
-- Journal notes only: the WHEN clause keeps every other event kind out of the index.
CREATE TRIGGER `search_fts_events_ai` AFTER INSERT ON `events` WHEN NEW.`kind` = 'journal.note' BEGIN
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	VALUES ('note', NEW.`id`, substr(json_extract(NEW.`payload`, '$.text'), 1, 80), NEW.`at`, json_extract(NEW.`payload`, '$.text'));
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_events_ad` AFTER DELETE ON `events` WHEN OLD.`kind` = 'journal.note' BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'note' AND `entity_id` = OLD.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_events_au` AFTER UPDATE OF `kind`, `payload`, `at` ON `events` BEGIN
	DELETE FROM `search_fts` WHERE `entity_type` = 'note' AND `entity_id` = OLD.`id`;
	INSERT INTO `search_fts` (`entity_type`, `entity_id`, `title`, `at`, `body`)
	SELECT 'note', NEW.`id`, substr(json_extract(NEW.`payload`, '$.text'), 1, 80), NEW.`at`, json_extract(NEW.`payload`, '$.text')
	WHERE NEW.`kind` = 'journal.note';
END;
