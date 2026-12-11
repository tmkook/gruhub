ALTER TABLE "client_device_accounts" ADD COLUMN IF NOT EXISTS "user_agent" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "today_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "yesterday_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "stat_date" integer;--> statement-breakpoint
ALTER TABLE "agent_pay_codes" DROP COLUMN IF EXISTS "notify_status";--> statement-breakpoint
ALTER TABLE "agent_pay_codes" DROP COLUMN IF EXISTS "notify_count";--> statement-breakpoint
ALTER TABLE "agent_pay_codes" DROP COLUMN IF EXISTS "notified_at";--> statement-breakpoint
ALTER TABLE "agent_pay_codes" DROP COLUMN IF EXISTS "next_notify_at";
