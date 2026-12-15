ALTER TABLE "gateway_daily_stats" DROP COLUMN "failed_amount";--> statement-breakpoint
ALTER TABLE "gateway_daily_stats" DROP COLUMN "failed_fee_amount";--> statement-breakpoint
ALTER TABLE "gateway_daily_stats" DROP COLUMN "failed_cost_amount";--> statement-breakpoint
ALTER TABLE "merchant_daily_stats" DROP COLUMN "failed_amount";--> statement-breakpoint
ALTER TABLE "merchant_daily_stats" DROP COLUMN "failed_fee_amount";--> statement-breakpoint
ALTER TABLE "merchant_daily_stats" DROP COLUMN "failed_cost_amount";