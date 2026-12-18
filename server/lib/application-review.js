/* ผลตรวจใบสมัครร้าน (0058, docs/CONTENT-AUDIT.md A7, mockup C in output/design/shop-page-commission-reject):
   the reasons the team picks when turning an application down. The applicant reads them in the email and on the join
   page (/partner/#/join), so each is a title and a line that says what it means. Kept in shop.applications.reject_reasons by code. */
import { choicesNow } from './choices.js';

/* the reasons now live in catalog.choices 'reject_reason' (0062, หลังบ้าน › รายการตัวเลือก): name = title, detail = line */
/** code → [title, line] of the reasons the team may pick now (the back office's review box) */
export const rejectReasonsNow = () => Object.fromEntries((choicesNow().reject_reason || []).filter((c) => !c.archived).map((c) => [c.code, [c.nameTh, c.detailTh || '']]));
/** the reasons as the applicant reads them: "title: line", the "other" one only as its title (the message says the rest).
    Old applications may name a reason archived since: still read. The caller warms the cache (choicesOf) first. */
export const reasonTexts = (codes = []) => {
  const rows = choicesNow().reject_reason || [];
  return (codes || []).map((k) => rows.find((c) => c.code === k)).filter(Boolean)
    .map((c) => (c.code === 'other' || !c.detailTh ? c.nameTh : `${c.nameTh}: ${c.detailTh}`));
};
/** days the applicant has to fix and send again */
export const FIX_DAYS = [14, 30];
