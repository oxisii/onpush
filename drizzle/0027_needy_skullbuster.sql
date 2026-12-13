CREATE TABLE `mcp_bind_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`mcp_key_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`mcp_key_id`) REFERENCES `mcp_keys`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_bind_codes_code_hash_unique` ON `mcp_bind_codes` (`code_hash`);--> statement-breakpoint
CREATE INDEX `mcp_bind_codes_mcp_key_idx` ON `mcp_bind_codes` (`mcp_key_id`);