// @mp/review-rules: apply planning for the review queue. Every statement finding is confirmed by a person; these
// pure functions turn a confirmed finding into item changes. Imports only types from @mp/contracts, so the API
// and the worker run the same rules (enforced by dependency-cruiser).
export const PACKAGE = "@mp/review-rules";
export { itemFromFields, planUpdate, snapshotMatches } from "./apply";
export type { NewItemResult, PlanItem, UpdatePlan } from "./apply";
