// Buttons under a WhatsApp template message: website links, a call button and quick replies.
// All buttons are static (the link / number is fixed when the template is made).

const LIMITS = { URL: 2, PHONE_NUMBER: 1, QUICK_REPLY: 3 };
const ORDER = ["URL", "PHONE_NUMBER", "QUICK_REPLY"];
const TEXT_MAX = 25;

function normalizePhoneForButton(value) {
    const raw = String(value || "").replace(/[\s()-]/g, "");
    if (/^\+\d{8,15}$/.test(raw)) return raw;
    if (/^91\d{10}$/.test(raw)) return `+${raw}`;
    if (/^0?[6-9]\d{9}$/.test(raw)) return `+91${raw.replace(/^0/, "")}`;
    return null;
}

// buttons: [{ type: "URL"|"PHONE_NUMBER"|"QUICK_REPLY", text, url?, phone_number? }]
// Returns { buttons, hasUrl } in the order WhatsApp needs (links, call, then quick replies) or { error }.
function validateButtons(buttons) {
    if (!Array.isArray(buttons)) return { error: "buttons must be a list" };
    const counts = { URL: 0, PHONE_NUMBER: 0, QUICK_REPLY: 0 };
    const seenText = new Set();
    const out = [];
    for (const item of buttons) {
        const type = String(item?.type || "").toUpperCase();
        if (!ORDER.includes(type)) return { error: `Unknown button type: ${item?.type}` };
        counts[type] += 1;
        if (counts[type] > LIMITS[type]) {
            const label = { URL: "website buttons", PHONE_NUMBER: "call button", QUICK_REPLY: "quick reply buttons" }[type];
            return { error: `You can add at most ${LIMITS[type]} ${label}` };
        }
        const text = String(item?.text || "").trim();
        if (!text) return { error: "Every button needs a name" };
        if (text.length > TEXT_MAX) return { error: `Button name "${text}" is too long (max ${TEXT_MAX} characters)` };
        const key = text.toLowerCase();
        if (seenText.has(key)) return { error: `Two buttons are named "${text}" - give each button a different name` };
        seenText.add(key);

        if (type === "URL") {
            const url = String(item?.url || "").trim();
            if (!/^https?:\/\/\S+$/i.test(url)) return { error: `The link for "${text}" must start with https://` };
            out.push({ type, text, url });
        } else if (type === "PHONE_NUMBER") {
            const phone = normalizePhoneForButton(item?.phone_number);
            if (!phone) return { error: `The phone number for "${text}" is not valid (use +91 and 10 digits)` };
            out.push({ type, text, phone_number: phone });
        } else {
            out.push({ type, text });
        }
    }
    out.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
    return { buttons: out, hasUrl: counts.URL > 0 };
}

module.exports = { LIMITS, TEXT_MAX, normalizePhoneForButton, validateButtons };
