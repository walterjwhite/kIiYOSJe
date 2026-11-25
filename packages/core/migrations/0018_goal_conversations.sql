ALTER TABLE `goal_questions` ADD `answered_by_action_id` text;
--> statement-breakpoint
CREATE TABLE `goal_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`thought_id` text NOT NULL,
	`adapter` text NOT NULL,
	`account` text,
	`thread_id` text NOT NULL,
	`counterpart` text NOT NULL,
	`anchor_signal_id` text,
	`state` text DEFAULT 'auto' NOT NULL,
	`state_reason` text,
	`agent_messages` integer DEFAULT 0 NOT NULL,
	`last_message_at` text,
	`expires_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`thought_id`) REFERENCES `thoughts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `goal_conversations_thread_idx` ON `goal_conversations` (`adapter`,`thread_id`);
