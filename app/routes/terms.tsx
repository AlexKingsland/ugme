// Public page: social-wall.cloverkitstudio.com/terms (see app/utils/legal-pages.ts)
import { legalPageResponse } from "../utils/legal-pages";
import { ORDER_RETENTION_DAYS } from "../utils/attribution.server";

export const loader = () => legalPageResponse("terms", { retentionDays: ORDER_RETENTION_DAYS });
