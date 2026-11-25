CREATE TABLE `goal_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`thought_id` text NOT NULL,
	`text` text NOT NULL,
	`author` text DEFAULT 'operator' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`action_id` text,
	`answer_signal_id` text,
	`asked_at` text,
	`answered_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`thought_id`) REFERENCES `thoughts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `goal_questions_thought_id_idx` ON `goal_questions` (`thought_id`);
