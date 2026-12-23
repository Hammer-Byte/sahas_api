// Phone and column-name helpers shared by every WhatsApp Promo import (Excel, CSV, typed rows, Sahas data).

const PHONE_HEADERS = [
    "phone",
    "phone_number",
    "phone_no",
    "phone_num",
    "mobile",
    "mobile_number",
    "mobile_no",
    "mobile_num",
    "number",
    "contact",
    "contact_number",
    "contact_no",
    "whatsapp",
    "whatsapp_number",
    "whatsapp_no",
    "whatsapp_num",
    "cell",
    "cell_number",
    "tel",
    "telephone",
    "student_phone",
    "student_mobile",
    "parent_phone",
    "parent_mobile",
    "guardian_phone",
    "guardian_mobile",
];
const NAME_HEADERS = ["name", "full_name", "student_name", "contact_name", "customer_name", "parent_name", "guardian_name"];
const EMAIL_HEADERS = ["email", "e_mail", "email_id", "e_mail_id", "email_address", "e_mail_address", "mail", "mail_id"];
const NOTES_HEADERS = ["notes", "note", "remarks", "remark", "comment", "comments", "description"];

// "Mobile No." -> "mobile_no", "E-mail ID" -> "e_mail_id"
function normalizeHeader(header) {
    return String(header ?? "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

function pickField(record, headers) {
    for (const header of headers) {
        const value = record?.[header];
        if (value != null && String(value).trim() !== "") return typeof value === "string" ? value.trim() : value;
    }
    return "";
}

/**
 * Cleans one phone value written in any common way:
 *   9876543210, 98765 43210, +91 98765 43210, 91-9876543210, (+91) 98765-43210, 09876543210, 0091 9876543210, 9876543210.0
 * Returns { phone } (10 digits) or { reason } explaining in plain words what is wrong.
 */
function cleanPhone(raw) {
    if (raw == null) return { reason: "Phone number is empty" };
    const text = String(raw).trim();
    if (!text) return { reason: "Phone number is empty" };

    // Excel turns long numbers into 9.82401234E9 and drops digits. We cannot guess them back.
    if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(text.replace(/\s/g, ""))) {
        return { reason: `Excel shortened this number (${text}). Format the phone column as Text and type the numbers again` };
    }

    const cleaned = text.replace(/^(\d+)\.0+$/, "$1");
    const parts = cleaned.split(/[/,;|&\n]+|\s+(?:and|or)\s+/i).filter((part) => part.replace(/\D/g, "").length >= 8);
    if (parts.length > 1) return { reason: "More than one number in one cell. Put one number in each row" };

    let digits = cleaned.replace(/\D/g, "");
    if (!digits) return { reason: `No digits found ("${text.slice(0, 20)}")` };
    if (digits.length === 14 && digits.startsWith("0091")) digits = digits.slice(4);
    else if (digits.length === 13 && digits.startsWith("091")) digits = digits.slice(3);
    else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);

    if (digits.length < 10) return { reason: `Only ${digits.length} digits. A mobile number has 10` };
    if (digits.length > 10) return { reason: `${digits.length} digits is too many. A mobile number has 10` };
    if (!/^[6-9]/.test(digits)) return { reason: "A mobile number starts with 6, 7, 8 or 9" };
    return { phone: digits };
}

module.exports = { PHONE_HEADERS, NAME_HEADERS, EMAIL_HEADERS, NOTES_HEADERS, normalizeHeader, pickField, cleanPhone };
