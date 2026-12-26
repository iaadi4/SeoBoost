-- AlterTable
ALTER TABLE "DomainReport" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "errorCount" INTEGER,
ADD COLUMN     "grade" TEXT,
ADD COLUMN     "host" TEXT,
ADD COLUMN     "noticeCount" INTEGER,
ADD COLUMN     "pagesCrawled" INTEGER,
ADD COLUMN     "shareToken" TEXT,
ADD COLUMN     "warningCount" INTEGER;

-- CreateTable
CREATE TABLE "ScanPage" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "linkTargets" TEXT[],
    "data" JSONB NOT NULL,

    CONSTRAINT "ScanPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScanPage_reportId_url_idx" ON "ScanPage"("reportId", "url");

-- CreateIndex
CREATE INDEX "ScanPage_linkTargets_idx" ON "ScanPage" USING GIN ("linkTargets");

-- CreateIndex
CREATE UNIQUE INDEX "ScanPage_reportId_seq_key" ON "ScanPage"("reportId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "DomainReport_shareToken_key" ON "DomainReport"("shareToken");

-- CreateIndex
CREATE INDEX "DomainReport_userId_createdAt_idx" ON "DomainReport"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "DomainReport_userId_host_createdAt_idx" ON "DomainReport"("userId", "host", "createdAt");

-- AddForeignKey
ALTER TABLE "ScanPage" ADD CONSTRAINT "ScanPage_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "DomainReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "scanCount" INTEGER NOT NULL DEFAULT 0;

-- Every existing report was a scan: carry the count over so the free-plan
-- limit is unchanged for current accounts.
UPDATE "User" SET "scanCount" = (
  SELECT COUNT(*) FROM "DomainReport" WHERE "DomainReport"."userId" = "User"."id"
);
