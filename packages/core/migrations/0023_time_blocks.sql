CREATE TABLE `time_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`thought_id` text NOT NULL,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`thought_id`) REFERENCES `thoughts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `time_blocks_thought_id_idx` ON `time_blocks` (`thought_id`);
