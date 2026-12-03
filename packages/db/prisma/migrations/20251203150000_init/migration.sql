-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Platform" AS ENUM ('linkedin', 'instagram', 'medium');

-- CreateEnum
CREATE TYPE "PublicationJobStatus" AS ENUM ('pending', 'preflight', 'executing', 'succeeded', 'failed', 'ambiguous', 'dry_run_complete');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('active', 'revoked', 'consumed');

-- CreateEnum
CREATE TYPE "AuthorizationStatus" AS ENUM ('active', 'revoked', 'consumed', 'expired');

-- CreateTable
CREATE TABLE "content_sessions" (
    "id" TEXT NOT NULL,
    "external_ref" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_objects" (
    "id" TEXT NOT NULL,
    "content_session_id" TEXT,
    "storage_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "byte_size" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_objects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_accounts" (
    "id" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "account_key" TEXT NOT NULL,
    "display_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drafts" (
    "id" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "platform_account_id" TEXT NOT NULL,
    "content_session_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "draft_versions" (
    "id" TEXT NOT NULL,
    "draft_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body_text" TEXT NOT NULL,
    "body_sha256" TEXT NOT NULL,
    "created_by" TEXT NOT NULL DEFAULT 'mcp',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "draft_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "draft_media_attachments" (
    "id" TEXT NOT NULL,
    "draft_id" TEXT NOT NULL,
    "media_object_id" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "draft_media_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" TEXT NOT NULL,
    "draft_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body_sha256" TEXT NOT NULL,
    "media_fingerprint_sha256" TEXT NOT NULL,
    "platform_account_id" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "approver_subject" TEXT NOT NULL,
    "approved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'active',

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publication_authorizations" (
    "id" TEXT NOT NULL,
    "draft_id" TEXT NOT NULL,
    "approval_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body_sha256" TEXT NOT NULL,
    "media_fingerprint_sha256" TEXT NOT NULL,
    "allow_mcp_trigger" BOOLEAN NOT NULL DEFAULT false,
    "authorized_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "status" "AuthorizationStatus" NOT NULL DEFAULT 'active',

    CONSTRAINT "publication_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publication_jobs" (
    "id" TEXT NOT NULL,
    "draft_id" TEXT NOT NULL,
    "platform_account_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body_sha256" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "triggered_by" TEXT NOT NULL,
    "status" "PublicationJobStatus" NOT NULL DEFAULT 'pending',
    "dry_run" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "publication_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publication_outcomes" (
    "publication_job_id" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "platform_post_id" TEXT,
    "error_code" TEXT,
    "error_detail" JSONB,
    "upstream_meta" JSONB,

    CONSTRAINT "publication_outcomes_pkey" PRIMARY KEY ("publication_job_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_objects_storage_key_key" ON "media_objects"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "platform_accounts_platform_account_key_key" ON "platform_accounts"("platform", "account_key");

-- CreateIndex
CREATE UNIQUE INDEX "draft_versions_draft_id_version_key" ON "draft_versions"("draft_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "draft_media_attachments_draft_id_media_object_id_key" ON "draft_media_attachments"("draft_id", "media_object_id");

-- CreateIndex
CREATE UNIQUE INDEX "publication_jobs_idempotency_key_key" ON "publication_jobs"("idempotency_key");

-- CreateIndex
CREATE INDEX "publication_jobs_draft_id_created_at_idx" ON "publication_jobs"("draft_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "publication_jobs_body_sha256_platform_account_id_status_idx" ON "publication_jobs"("body_sha256", "platform_account_id", "status");

-- AddForeignKey
ALTER TABLE "media_objects" ADD CONSTRAINT "media_objects_content_session_id_fkey" FOREIGN KEY ("content_session_id") REFERENCES "content_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_platform_account_id_fkey" FOREIGN KEY ("platform_account_id") REFERENCES "platform_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_content_session_id_fkey" FOREIGN KEY ("content_session_id") REFERENCES "content_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "draft_versions" ADD CONSTRAINT "draft_versions_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "draft_media_attachments" ADD CONSTRAINT "draft_media_attachments_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "draft_media_attachments" ADD CONSTRAINT "draft_media_attachments_media_object_id_fkey" FOREIGN KEY ("media_object_id") REFERENCES "media_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_platform_account_id_fkey" FOREIGN KEY ("platform_account_id") REFERENCES "platform_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_authorizations" ADD CONSTRAINT "publication_authorizations_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_authorizations" ADD CONSTRAINT "publication_authorizations_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "approvals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_jobs" ADD CONSTRAINT "publication_jobs_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_jobs" ADD CONSTRAINT "publication_jobs_platform_account_id_fkey" FOREIGN KEY ("platform_account_id") REFERENCES "platform_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_outcomes" ADD CONSTRAINT "publication_outcomes_publication_job_id_fkey" FOREIGN KEY ("publication_job_id") REFERENCES "publication_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;