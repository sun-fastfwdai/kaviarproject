import { sql } from "drizzle-orm";
import * as schema from "../db/schema";

const P = schema.campaignInfluencers;
/** Someone who filled in the open form and nobody has answered yet. They are not on the campaign: no brief, no count, no mail. */
export const applicant = sql`(${P.approvalStatus} = 'pending' and ${P.appliedAt} is not null)`;
/** On the campaign: neither taken off nor still waiting for an answer. */
export const onCampaign = sql`(${P.approvalStatus} <> 'dropped' and not ${applicant})`;
