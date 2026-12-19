ALTER TABLE `financial_snapshots` ADD `is_estimated` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `financial_snapshots` ADD `calc_version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `financial_snapshots` ADD `market_cost` real;--> statement-breakpoint
-- Keep one snapshot per user and period (the most recently calculated) before enforcing it
DELETE FROM `financial_snapshots` WHERE `id` IN (
  SELECT `id` FROM (
    SELECT `id`, ROW_NUMBER() OVER (
      PARTITION BY `user_id`, `year`, coalesce(`month`, 0)
      ORDER BY coalesce(`updated_at`, `created_at`, '') DESC, `id` DESC
    ) AS `rn`
    FROM `financial_snapshots`
  ) WHERE `rn` > 1
);--> statement-breakpoint
-- Snapshots last calculated more than 7 days after their period ended carry later values
UPDATE `financial_snapshots` SET `is_estimated` = 1
WHERE julianday(coalesce(`updated_at`, `created_at`)) - julianday(`snapshot_date`) > 7;--> statement-breakpoint
CREATE UNIQUE INDEX `financial_snapshots_user_period_uq` ON `financial_snapshots` (`user_id`,`year`,coalesce(`month`, 0));
