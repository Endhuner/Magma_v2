-- 0000_vaz — a váz-szelet táblái (users, audit_log, trash, app_settings,
-- document_sequences, attendance_punches, leave_requests).
--
-- SZABÁLY: deployolt migrációt SOHA nem szerkesztünk. Változtatás = új fájl.
-- SZABÁLY: minden migráció additív — a `runMigrations` ezért futtathatja
-- migrációnként egyetlen tranzakcióban, tábla-újraépítés nélkül.
--
-- A `users` táblát a többi mind hivatkozza, ezért ez a fájl az első.
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`role` text DEFAULT 'operator' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`pin_hash` text,
	`active` integer DEFAULT 1 NOT NULL,
	`last_login_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `users_active_idx` ON `users` (`active`);
--> statement-breakpoint
CREATE INDEX `users_role_idx` ON `users` (`role`);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`entity_name` text DEFAULT '' NOT NULL,
	`action` text NOT NULL,
	`changes` text,
	`notes` text,
	`user_id` text,
	`user_name` text DEFAULT '' NOT NULL,
	`request_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `audit_entity_idx` ON `audit_log` (`entity_type`,`entity_id`);
--> statement-breakpoint
CREATE INDEX `audit_created_idx` ON `audit_log` (`created_at`);
--> statement-breakpoint
CREATE INDEX `audit_user_idx` ON `audit_log` (`user_id`);
--> statement-breakpoint
CREATE TABLE `trash` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`entity_name` text DEFAULT '' NOT NULL,
	`payload` text NOT NULL,
	`deleted_by` text,
	`deleted_by_name` text DEFAULT '' NOT NULL,
	`deleted_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`deleted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `trash_deleted_at_idx` ON `trash` (`deleted_at`);
--> statement-breakpoint
CREATE INDEX `trash_entity_idx` ON `trash` (`entity_type`,`entity_id`);
--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text DEFAULT '{}' NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `document_sequences` (
	`kind` text PRIMARY KEY NOT NULL,
	`next` integer DEFAULT 1 NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `attendance_punches` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`work_date` text NOT NULL,
	`in_at` text NOT NULL,
	`out_at` text,
	`source` text DEFAULT 'kiosk' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT `attendance_out_after_in` CHECK(out_at IS NULL OR out_at > in_at)
);
--> statement-breakpoint
CREATE INDEX `attendance_emp_date_idx` ON `attendance_punches` (`employee_id`,`work_date`);
--> statement-breakpoint
CREATE INDEX `attendance_work_date_idx` ON `attendance_punches` (`work_date`);
--> statement-breakpoint
-- Dolgozónként legfeljebb EGY nyitott sáv — a duplán-belépés adatbázis-szinten
-- kizárva. A WHERE-ben minősítés nélküli oszlopnév áll: a SQLite a részleges
-- index feltételében nem fogad el `tábla.oszlop` alakot.
CREATE UNIQUE INDEX `attendance_one_open_idx` ON `attendance_punches` (`employee_id`) WHERE out_at IS NULL;
--> statement-breakpoint
CREATE TABLE `leave_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`requested_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`decided_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT `leave_range_check` CHECK(to_date >= from_date)
);
--> statement-breakpoint
CREATE INDEX `leave_employee_idx` ON `leave_requests` (`employee_id`);
--> statement-breakpoint
CREATE INDEX `leave_status_idx` ON `leave_requests` (`status`);
--> statement-breakpoint
CREATE INDEX `leave_range_idx` ON `leave_requests` (`from_date`,`to_date`);
