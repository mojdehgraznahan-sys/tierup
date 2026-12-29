-- Libraries near a ZIP code, with no Google (PLAN-nearby-libraries.md §9): libraries come from the IMLS Public
-- Libraries Survey and are saved with its outlet id ("VA0026-029") instead of a Google place id.
ALTER TABLE "PublicPlace" RENAME COLUMN "googlePlaceId" TO "sourceId";
ALTER INDEX "PublicPlace_googlePlaceId_key" RENAME TO "PublicPlace_sourceId_key";
