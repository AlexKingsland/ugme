// Public page: social-wall.cloverkitstudio.com/content-policy (see app/utils/legal-pages.ts)
import { legalPageResponse } from "../utils/legal-pages";
import { ORDER_RETENTION_DAYS } from "../utils/attribution.server";

export const loader = () => legalPageResponse("content-policy", { retentionDays: ORDER_RETENTION_DAYS });
