CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"bio" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"role" text DEFAULT 'merchant',
	"merchant_id" integer,
	"enabled" boolean DEFAULT true NOT NULL,
	"two_factor_enabled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchant_apps" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" integer NOT NULL,
	"app_id" varchar(32) NOT NULL,
	"app_key" varchar(255) NOT NULL,
	"app_name" varchar(64) NOT NULL,
	"remark" varchar(255),
	"notify_url" varchar(512),
	"allowed_ips" "cidr"[],
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merchant_ledgers" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" integer NOT NULL,
	"order_id" integer,
	"event_type" varchar(16) NOT NULL,
	"event_amount" integer DEFAULT 0 NOT NULL,
	"balance_before" integer DEFAULT 0 NOT NULL,
	"balance_after" integer DEFAULT 0 NOT NULL,
	"remark" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" serial PRIMARY KEY NOT NULL,
	"username" varchar(64) NOT NULL,
	"password" varchar(255) NOT NULL,
	"full_name" varchar(128) NOT NULL,
	"short_name" varchar(64) NOT NULL,
	"legal_name" varchar(64) NOT NULL,
	"legal_phone" varchar(32) NOT NULL,
	"legal_email" varchar(128) NOT NULL,
	"legal_idcard" varchar(255) NOT NULL,
	"legal_address" varchar(255) NOT NULL,
	"legal_license" varchar(128),
	"legal_entity_type" varchar(24) NOT NULL,
	"legal_idcard_photo" varchar(512),
	"legal_license_photo" varchar(512),
	"currency" varchar(3) NOT NULL,
	"balance" integer DEFAULT 0 NOT NULL,
	"contract_agreed" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar(255) NOT NULL,
	"name" varchar(64) NOT NULL,
	"value" varchar(128) NOT NULL,
	"remark" varchar(64) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "order_request_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"order_no" varchar(64) NOT NULL,
	"log_type" varchar(24) NOT NULL,
	"request_url" text NOT NULL,
	"request_body" text NOT NULL,
	"response_code" integer,
	"response_body" text,
	"duration_ms" integer,
	"result" varchar(24) NOT NULL,
	"error" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" integer NOT NULL,
	"app_id" varchar(32),
	"main_channel_id" integer,
	"sub_channel_id" integer,
	"gateway_id" integer,
	"merchant_no" varchar(64) NOT NULL,
	"gateway_request_no" varchar(64),
	"gateway_no" varchar(128),
	"order_no" varchar(64) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"amount" integer NOT NULL,
	"payload" jsonb,
	"extra" jsonb,
	"notify_url" text,
	"notify_count" integer DEFAULT 0 NOT NULL,
	"notify_status" varchar(24) DEFAULT 'pending' NOT NULL,
	"pay_url" text,
	"pay_type" varchar(32) DEFAULT 'other' NOT NULL,
	"pay_status" varchar(24) DEFAULT 'pending' NOT NULL,
	"direction" varchar(24) DEFAULT 'payin' NOT NULL,
	"fee_rate" integer DEFAULT 0 NOT NULL,
	"fee_fixed" integer DEFAULT 0 NOT NULL,
	"fee_amount" integer DEFAULT 0 NOT NULL,
	"cost_rate" integer DEFAULT 0 NOT NULL,
	"cost_fixed" integer DEFAULT 0 NOT NULL,
	"cost_amount" integer DEFAULT 0 NOT NULL,
	"profit_amount" integer DEFAULT 0 NOT NULL,
	"settlement_amount" integer DEFAULT 0 NOT NULL,
	"settlement_status" varchar(24) DEFAULT 'pending' NOT NULL,
	"paid_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"settlement_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "admin_menu_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"href" varchar(128) NOT NULL,
	"label" varchar(64) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "admin_menu_items_href_unique" UNIQUE("href")
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(64) NOT NULL,
	"name" varchar(64) NOT NULL,
	"group_name" varchar(32) NOT NULL,
	"description" varchar(255) DEFAULT '' NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"role_id" integer NOT NULL,
	"permission_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(32) NOT NULL,
	"name" varchar(64) NOT NULL,
	"description" varchar(255) DEFAULT '' NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sub_channel_gateways" (
	"id" serial PRIMARY KEY NOT NULL,
	"sub_channel_id" integer NOT NULL,
	"gateway_id" integer NOT NULL,
	"min_amount" integer DEFAULT 0 NOT NULL,
	"max_amount" integer DEFAULT 0 NOT NULL,
	"allowed_amount" integer[],
	"priority" integer DEFAULT 1 NOT NULL,
	"weight" integer DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sub_channels" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(128) NOT NULL,
	"remark" varchar(255),
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "gateways" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(128) NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"direction" varchar(24) DEFAULT 'payin' NOT NULL,
	"pay_type" varchar(32) DEFAULT 'other' NOT NULL,
	"fee_rate" integer DEFAULT 0 NOT NULL,
	"fee_fixed" integer DEFAULT 0 NOT NULL,
	"icon_url" varchar(128),
	"adapter_uri" varchar(256) NOT NULL,
	"adapter_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"remark" varchar(255),
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merchant_main_channels" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" integer NOT NULL,
	"main_channel_id" integer NOT NULL,
	"fee_rate" integer DEFAULT 0 NOT NULL,
	"fee_fixed" integer DEFAULT 0 NOT NULL,
	"direction" varchar(24) DEFAULT 'payin' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "payment_interfaces" (
	"id" serial PRIMARY KEY NOT NULL,
	"uri" varchar(64) NOT NULL,
	"name" varchar(128) NOT NULL,
	"description" varchar(255) DEFAULT '' NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "main_sub_channels" (
	"id" serial PRIMARY KEY NOT NULL,
	"main_channel_id" integer NOT NULL,
	"sub_channel_id" integer NOT NULL,
	"strategy" varchar(24) DEFAULT 'quality' NOT NULL,
	"priority" integer DEFAULT 1 NOT NULL,
	"weight" integer DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "main_channels" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(64) NOT NULL,
	"name" varchar(128) NOT NULL,
	"remark" varchar(255),
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "gateway_daily_stats" (
	"id" serial PRIMARY KEY NOT NULL,
	"gateway_id" integer NOT NULL,
	"currency" varchar(3) NOT NULL,
	"order_count" integer DEFAULT 0 NOT NULL,
	"success_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"success_amount" integer DEFAULT 0 NOT NULL,
	"failed_amount" integer DEFAULT 0 NOT NULL,
	"success_fee_amount" integer DEFAULT 0 NOT NULL,
	"failed_fee_amount" integer DEFAULT 0 NOT NULL,
	"success_cost_amount" integer DEFAULT 0 NOT NULL,
	"failed_cost_amount" integer DEFAULT 0 NOT NULL,
	"success_rate" smallint DEFAULT 0 NOT NULL,
	"stat_date" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merchant_daily_stats" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" integer NOT NULL,
	"main_channel_id" integer,
	"sub_channel_id" integer,
	"gateway_id" integer,
	"currency" varchar(3) NOT NULL,
	"direction" varchar(24) DEFAULT 'payin' NOT NULL,
	"order_count" integer DEFAULT 0 NOT NULL,
	"success_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"success_amount" integer DEFAULT 0 NOT NULL,
	"failed_amount" integer DEFAULT 0 NOT NULL,
	"success_fee_amount" integer DEFAULT 0 NOT NULL,
	"failed_fee_amount" integer DEFAULT 0 NOT NULL,
	"success_cost_amount" integer DEFAULT 0 NOT NULL,
	"failed_cost_amount" integer DEFAULT 0 NOT NULL,
	"success_rate" smallint DEFAULT 0 NOT NULL,
	"stat_date" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "agent_pay_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"gateway_id" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"client_id" integer NOT NULL,
	"device_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"order_id" integer,
	"pay_url" text,
	"pay_params" jsonb,
	"pay_query" jsonb,
	"pay_amount" integer NOT NULL,
	"pay_expires" timestamp with time zone NOT NULL,
	"pay_status" integer DEFAULT 0 NOT NULL,
	"paid_at" timestamp with time zone,
	"notify_status" varchar(24) DEFAULT 'pending' NOT NULL,
	"notify_count" integer DEFAULT 0 NOT NULL,
	"notified_at" timestamp with time zone,
	"next_notify_at" timestamp with time zone,
	CONSTRAINT "agent_pay_codes_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
CREATE TABLE "client_device_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"gateway_id" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"client_id" integer NOT NULL,
	"device_id" integer NOT NULL,
	"external_id" text NOT NULL,
	"nickname" text NOT NULL,
	"avatar" text,
	"balance" integer DEFAULT 0 NOT NULL,
	"cookie" text,
	"extra" jsonb,
	"priority" integer DEFAULT 0 NOT NULL,
	"ready_status" boolean DEFAULT false NOT NULL,
	"login_status" boolean DEFAULT false NOT NULL,
	"last_check_at" timestamp with time zone,
	CONSTRAINT "client_device_accounts_gateway_id_external_id_unique" UNIQUE("gateway_id","external_id"),
	CONSTRAINT "client_device_accounts_gateway_id_client_id_device_id_id_unique" UNIQUE("gateway_id","client_id","device_id","id")
);
--> statement-breakpoint
CREATE TABLE "client_devices" (
	"id" serial PRIMARY KEY NOT NULL,
	"gateway_id" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"client_id" integer NOT NULL,
	"device_uid" text NOT NULL,
	"device_name" text NOT NULL,
	"device_model" text NOT NULL,
	"ping_ms" integer DEFAULT 0 NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"region" text,
	"city" text,
	"online_status" boolean DEFAULT false NOT NULL,
	"ready_status" boolean DEFAULT false NOT NULL,
	CONSTRAINT "client_devices_client_id_device_uid_unique" UNIQUE("client_id","device_uid"),
	CONSTRAINT "client_devices_gateway_id_client_id_id_unique" UNIQUE("gateway_id","client_id","id")
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" serial PRIMARY KEY NOT NULL,
	"gateway_id" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"balance" integer DEFAULT 0 NOT NULL,
	"currency" varchar(3) NOT NULL,
	"nickname" text NOT NULL,
	"min_amount" integer DEFAULT 0 NOT NULL,
	"max_amount" integer DEFAULT 0 NOT NULL,
	"daily_limit" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "clients_username_unique" UNIQUE("username"),
	CONSTRAINT "clients_gateway_id_id_unique" UNIQUE("gateway_id","id")
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_apps" ADD CONSTRAINT "merchant_apps_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_ledgers" ADD CONSTRAINT "merchant_ledgers_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_request_logs" ADD CONSTRAINT "order_request_logs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_main_channel_id_main_channels_id_fk" FOREIGN KEY ("main_channel_id") REFERENCES "public"."main_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_sub_channel_id_sub_channels_id_fk" FOREIGN KEY ("sub_channel_id") REFERENCES "public"."sub_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_gateway_id_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "public"."gateways"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sub_channel_gateways" ADD CONSTRAINT "sub_channel_gateways_sub_channel_id_sub_channels_id_fk" FOREIGN KEY ("sub_channel_id") REFERENCES "public"."sub_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sub_channel_gateways" ADD CONSTRAINT "sub_channel_gateways_gateway_id_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "public"."gateways"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_main_channels" ADD CONSTRAINT "merchant_main_channels_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_main_channels" ADD CONSTRAINT "merchant_main_channels_main_channel_id_main_channels_id_fk" FOREIGN KEY ("main_channel_id") REFERENCES "public"."main_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "main_sub_channels" ADD CONSTRAINT "main_sub_channels_main_channel_id_main_channels_id_fk" FOREIGN KEY ("main_channel_id") REFERENCES "public"."main_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "main_sub_channels" ADD CONSTRAINT "main_sub_channels_sub_channel_id_sub_channels_id_fk" FOREIGN KEY ("sub_channel_id") REFERENCES "public"."sub_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_pay_codes" ADD CONSTRAINT "agent_pay_codes_gateway_id_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "public"."gateways"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_pay_codes" ADD CONSTRAINT "agent_pay_codes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_pay_codes" ADD CONSTRAINT "pool_account_owner_fk" FOREIGN KEY ("gateway_id","client_id","device_id","account_id") REFERENCES "public"."client_device_accounts"("gateway_id","client_id","device_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_device_accounts" ADD CONSTRAINT "client_device_accounts_gateway_id_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "public"."gateways"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_device_accounts" ADD CONSTRAINT "client_device_accounts_gateway_id_client_id_device_id_client_devices_gateway_id_client_id_id_fk" FOREIGN KEY ("gateway_id","client_id","device_id") REFERENCES "public"."client_devices"("gateway_id","client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_devices" ADD CONSTRAINT "client_devices_gateway_id_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "public"."gateways"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_devices" ADD CONSTRAINT "client_devices_gateway_id_client_id_clients_gateway_id_id_fk" FOREIGN KEY ("gateway_id","client_id") REFERENCES "public"."clients"("gateway_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_gateway_id_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "public"."gateways"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "twoFactor_secret_idx" ON "two_factor" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "twoFactor_userId_idx" ON "two_factor" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_apps_app_id_uq" ON "merchant_apps" USING btree ("app_id");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_apps_merchant_app_uq" ON "merchant_apps" USING btree ("merchant_id","app_name");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_ledgers_order_event_uq" ON "merchant_ledgers" USING btree ("order_id","event_type");--> statement-breakpoint
CREATE INDEX "wallet_ledgers_merchant_created_idx" ON "merchant_ledgers" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "merchants_username_uq" ON "merchants" USING btree ("username");--> statement-breakpoint
CREATE UNIQUE INDEX "settings_key_uq" ON "settings" USING btree ("key");--> statement-breakpoint
CREATE INDEX "request_logs_order_id_idx" ON "order_request_logs" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "request_logs_order_no_idx" ON "order_request_logs" USING btree ("order_no");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_gateway_request_no_uq" ON "orders" USING btree ("gateway_request_no");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_order_no_uq" ON "orders" USING btree ("order_no");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_merchant_no_uq" ON "orders" USING btree ("merchant_id","merchant_no");--> statement-breakpoint
CREATE UNIQUE INDEX "permissions_code_uq" ON "permissions" USING btree ("code");--> statement-breakpoint
CREATE INDEX "permissions_group_idx" ON "permissions" USING btree ("group_name");--> statement-breakpoint
CREATE UNIQUE INDEX "role_permissions_uq" ON "role_permissions" USING btree ("role_id","permission_id");--> statement-breakpoint
CREATE INDEX "role_permissions_role_idx" ON "role_permissions" USING btree ("role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_code_uq" ON "roles" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_gateways_uq" ON "sub_channel_gateways" USING btree ("sub_channel_id","gateway_id");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_products_uq" ON "merchant_main_channels" USING btree ("merchant_id","main_channel_id","direction");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_interfaces_uri_uq" ON "payment_interfaces" USING btree ("uri");--> statement-breakpoint
CREATE UNIQUE INDEX "product_channels_uq" ON "main_sub_channels" USING btree ("main_channel_id","sub_channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_code_uq" ON "main_channels" USING btree ("code");--> statement-breakpoint
CREATE INDEX "gateway_stats_gateway_date_idx" ON "gateway_daily_stats" USING btree ("gateway_id","stat_date");--> statement-breakpoint
CREATE INDEX "merchant_stats_date_idx" ON "merchant_daily_stats" USING btree ("merchant_id","stat_date");--> statement-breakpoint
CREATE INDEX "merchant_stats_dimensions_idx" ON "merchant_daily_stats" USING btree ("main_channel_id","sub_channel_id","gateway_id");--> statement-breakpoint
CREATE INDEX "agent_pay_codes_client_id_paid_at_index" ON "agent_pay_codes" USING btree ("client_id","paid_at");--> statement-breakpoint
CREATE INDEX "agent_pay_codes_device_id_paid_at_index" ON "agent_pay_codes" USING btree ("device_id","paid_at");--> statement-breakpoint
CREATE INDEX "agent_pay_codes_account_id_paid_at_index" ON "agent_pay_codes" USING btree ("account_id","paid_at");