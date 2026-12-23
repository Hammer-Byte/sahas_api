// Plain-language help for rejected WhatsApp templates: Meta code -> what it means + how to fix it.

const REJECTION_GUIDE = {
    INVALID_FORMAT: {
        meaning: "Meta could not accept the way the message is written.",
        howToFix:
            "Check that the message does not start or end with a variable, variables are numbered {{1}}, {{2}}... with no gaps, there are no line breaks inside a variable, and the button link is a full https:// link.",
    },
    INVALID_FORMAT_CONTENT: {
        meaning: "Something in the message text breaks Meta's format rules.",
        howToFix:
            "Remove special characters, emojis next to variables, repeated line breaks or too many spaces, and make sure each variable has a clear example value.",
    },
    TAG_CONTENT_MISMATCH: {
        meaning: "The message reads like a different category than Marketing (for example an OTP or an order update).",
        howToFix: "Rewrite it as a promotion or announcement and avoid account, order or login wording.",
    },
    INCORRECT_CATEGORY: {
        meaning: "The message content does not match the category selected.",
        howToFix: "Rewrite the message as a promotion, offer or announcement.",
    },
    PROMOTIONAL: {
        meaning: "Meta says this message is promotional but was sent as a non-marketing template.",
        howToFix: "Sahas always uses the Marketing category. Resubmit with simpler promotional wording.",
    },
    SCAM: {
        meaning: "Meta flagged the message as possible spam or a scam.",
        howToFix: "Remove urgent or money-related wording, shortened links and requests for personal details, then resubmit.",
    },
    ABUSIVE_CONTENT: {
        meaning: "Meta found abusive, threatening or offensive wording.",
        howToFix: "Remove the offending words and resubmit with a polite message.",
    },
    PARAMETER_MISMATCH: {
        meaning: "The example values do not match the variables in the message.",
        howToFix: "Give one example value for every variable and make sure there are no extra or missing ones.",
    },
    MEDIA_SAMPLE_INVALID: {
        meaning: "The sample image, PDF or video was not accepted.",
        howToFix: "Upload a smaller JPG/PNG image (under 5 MB), a PDF (under 100 MB) or an MP4 video (under 16 MB).",
    },
};

function getRejectionHelp(code) {
    const key = String(code || "")
        .trim()
        .toUpperCase();
    if (!key || key === "NONE") return null;
    const known = REJECTION_GUIDE[key];
    if (known) return { code: key, ...known };
    return {
        code: key,
        meaning: "Meta rejected this template.",
        howToFix:
            "Simplify the message (plain wording, no special characters, examples for every variable), then edit and resubmit. If it is rejected again, contact support with this code.",
    };
}

// Template names may only use lowercase letters, numbers and underscores (Meta rule).
// Anything else the client types is fixed instead of rejected: "New Batch-Offer" -> "new_batch_offer".
function normalizeTemplateName(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[\s\-.]+/g, "_")
        .replace(/[^a-z0-9_]/g, "")
        .replace(/_+/g, "_")
        .replace(/^_+|_+$/g, "");
}

module.exports = { REJECTION_GUIDE, getRejectionHelp, normalizeTemplateName };
