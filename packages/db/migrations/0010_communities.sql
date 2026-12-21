ALTER TYPE "public"."notification_kind" ADD VALUE 'reply';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'answer_selected';--> statement-breakpoint
CREATE TABLE "communities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"name_ar" text NOT NULL,
	"about" text NOT NULL,
	"about_ar" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "communities_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "community_members" (
	"community_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "community_members_community_id_user_id_pk" PRIMARY KEY("community_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "community_id" uuid;--> statement-breakpoint
ALTER TABLE "community_members" ADD CONSTRAINT "community_members_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_members" ADD CONSTRAINT "community_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "community_members_user_idx" ON "community_members" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_community_idx" ON "posts" USING btree ("community_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
INSERT INTO "communities" ("slug", "name", "name_ar", "about", "about_ar") VALUES
	('accounting', 'Accounting and finance', 'المحاسبة والمالية', 'Reporting, audit, tax and financial planning.', 'التقارير والتدقيق والضرائب والتخطيط المالي.'),
	('architecture', 'Architecture and design', 'العمارة والتصميم', 'Buildings, interiors, products and visual design.', 'المباني والديكور الداخلي والمنتجات والتصميم المرئي.'),
	('construction', 'Construction and trades', 'البناء والحرف', 'Site work, skilled trades and project delivery.', 'أعمال المواقع والحرف الماهرة وتنفيذ المشاريع.'),
	('education', 'Education', 'التعليم', 'Teaching, training and running schools.', 'التدريس والتدريب وإدارة المدارس.'),
	('engineering', 'Engineering', 'الهندسة', 'Civil, mechanical, electrical and industrial engineering.', 'الهندسة المدنية والميكانيكية والكهربائية والصناعية.'),
	('healthcare', 'Healthcare', 'الرعاية الصحية', 'Clinical practice, nursing and health services.', 'الممارسة السريرية والتمريض والخدمات الصحية.'),
	('hospitality', 'Hospitality and tourism', 'الضيافة والسياحة', 'Hotels, restaurants, travel and events.', 'الفنادق والمطاعم والسفر والفعاليات.'),
	('human-resources', 'Human resources', 'الموارد البشرية', 'Hiring, pay, policy and people development.', 'التوظيف والأجور والسياسات وتطوير العاملين.'),
	('law', 'Law', 'القانون', 'Legal practice, contracts and compliance.', 'الممارسة القانونية والعقود والامتثال.'),
	('logistics', 'Logistics and supply chain', 'الخدمات اللوجستية وسلسلة الإمداد', 'Transport, warehousing and purchasing.', 'النقل والتخزين والمشتريات.'),
	('marketing', 'Marketing and media', 'التسويق والإعلام', 'Brand, content, journalism and advertising.', 'العلامات التجارية والمحتوى والصحافة والإعلان.'),
	('science', 'Science and research', 'العلوم والبحث', 'Laboratory, field and academic research.', 'البحث المخبري والميداني والأكاديمي.'),
	('technology', 'Technology', 'التقنية', 'Software, data, security and infrastructure.', 'البرمجيات والبيانات والأمن والبنية التحتية.')
ON CONFLICT ("slug") DO NOTHING;
