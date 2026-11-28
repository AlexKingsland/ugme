// Public page: social-wall.cloverkitstudio.com/privacy (see app/utils/legal-pages.ts)
import { legalPageResponse } from "../utils/legal-pages";
import { ORDER_RETENTION_DAYS } from "../utils/attribution.server";

export const loader = () => legalPageResponse("privacy", { retentionDays: ORDER_RETENTION_DAYS });
