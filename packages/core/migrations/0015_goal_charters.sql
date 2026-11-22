CREATE TABLE `charters` (
	`id` text PRIMARY KEY NOT NULL,
	`thought_id` text NOT NULL,
	`scope` text DEFAULT 'goal' NOT NULL,
	`signal_id` text,
	`status` text DEFAULT 'collecting' NOT NULL,
	`question_count` integer DEFAULT 0 NOT NULL,
	`turns` text DEFAULT '[]' NOT NULL,
	`draft` text,
	`accepted_direction_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`thought_id`) REFERENCES `thoughts`(`id`) ON DELETE CASCADE,
	FOREIGN KEY (`signal_id`) REFERENCES `signals`(`id`)
);
--> statement-breakpoint
CREATE INDEX `charters_thought_id_idx` ON `charters` (`thought_id`);
