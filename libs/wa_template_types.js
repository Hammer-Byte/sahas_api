// Marketing template types beyond "custom" / "limited_time_offer".
// The UI sends Meta-style components; these checks give the client a clear message before MSG91/Meta sees it.

const MEDIA = ["IMAGE", "VIDEO"];
const CARD_BUTTONS = ["URL", "QUICK_REPLY", "PHONE_NUMBER"];
const CARD_MIN = 2;
const CARD_MAX = 10;
const TEXT_MAX = 25;
const CARD_TEXT_MAX = 160;

const up = (v) => String(v || "").toUpperCase();
const find = (components, type) => (components || []).find((c) => up(c?.type) === type);

function onlyTypes(components, allowed) {
    const bad = (components || []).find((c) => !allowed.includes(up(c?.type)));
    return bad ? `Unexpected part "${bad.type}" in this template type` : null;
}

function validateCarousel(components) {
    const extra = onlyTypes(components, ["BODY", "CAROUSEL"]);
    if (extra) return { error: extra };
    if (!find(components, "BODY")?.text) return { error: "Write the message that appears above the cards" };
    const car = find(components, "CAROUSEL");
    const cards = Array.isArray(car?.cards) ? car.cards : [];
    if (cards.length < CARD_MIN) return { error: `A carousel needs at least ${CARD_MIN} cards` };
    if (cards.length > CARD_MAX) return { error: `A carousel can have at most ${CARD_MAX} cards` };
    let format = null;
    let signature = null;
    for (let i = 0; i < cards.length; i++) {
        const n = i + 1;
        const comps = cards[i]?.components || [];
        const header = find(comps, "HEADER");
        const f = up(header?.format);
        if (!MEDIA.includes(f)) return { error: `Card ${n}: add an image or a video` };
        const handle = header?.example?.header_handle || header?.example?.header_url;
        if (!handle || (Array.isArray(handle) && !handle.length)) return { error: `Card ${n}: upload the sample ${f.toLowerCase()}` };
        if (format && f !== format) return { error: "All cards must use the same kind of media (all images or all videos)" };
        format = f;
        const cardBody = find(comps, "BODY");
        if (cardBody?.text && String(cardBody.text).length > CARD_TEXT_MAX) {
            return { error: `Card ${n}: text is too long (maximum ${CARD_TEXT_MAX} characters)` };
        }
        if (cardBody?.text && /\{\{/.test(cardBody.text)) return { error: `Card ${n}: card text cannot have {{blanks}}` };
        const buttons = find(comps, "BUTTONS")?.buttons || [];
        if (!buttons.length) return { error: `Card ${n}: add a button` };
        if (buttons.length > 2) return { error: `Card ${n}: at most 2 buttons per card` };
        for (const b of buttons) {
            if (!CARD_BUTTONS.includes(up(b.type))) return { error: `Card ${n}: unsupported button type` };
            if (!String(b.text || "").trim() || String(b.text).length > TEXT_MAX) {
                return { error: `Card ${n}: button name is required (maximum ${TEXT_MAX} characters)` };
            }
            if (up(b.type) === "URL" && !/^https?:\/\/\S+$/i.test(String(b.url || ""))) {
                return { error: `Card ${n}: website link must start with https://` };
            }
        }
        // Meta: every card must have the same layout (same text yes/no, same button kinds in the same order)
        const sig = `${cardBody?.text ? "T" : "-"}|${buttons.map((b) => up(b.type)).join(",")}`;
        if (signature && sig !== signature) {
            return { error: `Card ${n} looks different from card 1. Every card needs the same parts and the same kind of buttons` };
        }
        signature = sig;
    }
    return { ok: true, button_url: cards.some((c) => (find(c.components, "BUTTONS")?.buttons || []).some((b) => up(b.type) === "URL")) };
}

function validateCallPermission(components) {
    const extra = onlyTypes(components, ["BODY", "CALL_PERMISSION_REQUEST"]);
    if (extra) return { error: extra };
    if (!find(components, "BODY")?.text) return { error: "Write the message people will see" };
    if (!find(components, "CALL_PERMISSION_REQUEST")) return { error: "Call permission part is missing" };
    return { ok: true, button_url: false };
}

function validateProduct(components) {
    const extra = onlyTypes(components, ["BODY", "FOOTER", "BUTTONS"]);
    if (extra) return { error: extra };
    if (!find(components, "BODY")?.text) return { error: "Write the message people will see" };
    const buttons = find(components, "BUTTONS")?.buttons || [];
    if (buttons.length !== 1 || up(buttons[0].type) !== "CATALOG")
        return { error: "A product message needs exactly one View catalog button" };
    if (!String(buttons[0].text || "").trim() || String(buttons[0].text).length > TEXT_MAX) {
        return { error: `Button name is required (maximum ${TEXT_MAX} characters)` };
    }
    return { ok: true, button_url: false };
}

const VALIDATORS = { carousel: validateCarousel, call_permission: validateCallPermission, product: validateProduct };

// Returns { handled:false } for custom / limited_time_offer, otherwise { handled:true, error } or { handled:true, components, button_url }
function validateTypedComponents(subtype, components) {
    const fn = VALIDATORS[String(subtype || "").toLowerCase()];
    if (!fn) return { handled: false };
    if (!Array.isArray(components) || !components.length) return { handled: true, error: "components are required" };
    const out = fn(components);
    if (out.error) return { handled: true, error: out.error };
    return { handled: true, components, button_url: out.button_url };
}

const CATEGORIES = ["Marketing", "Utility"];
const UTILITY_TYPES = ["custom", "call_permission"];
// Meta moves a "Utility" message that sounds like an advertisement to Marketing (or rejects it).
const PROMO_RE = /\b(offers?|discounts?|sale|coupons?|cashback|limited time|buy now|hurry|special price|promo(?:tion)?)\b|% off/i;

// Returns the normalised category name, or { error }.
function checkCategory(category, subtype, bodyText) {
    const wanted = String(category || "Marketing")
        .trim()
        .toLowerCase();
    const name = CATEGORIES.find((c) => c.toLowerCase() === wanted);
    if (!name) return { error: "Category must be Marketing or Utility" };
    if (name === "Utility") {
        if (!UTILITY_TYPES.includes(String(subtype || "custom").toLowerCase())) {
            return { error: "Utility messages can only be Custom or Call Request Permission" };
        }
        if (PROMO_RE.test(String(bodyText || ""))) {
            return {
                error: "This reads like an offer. A Utility message must only give useful information. Remove the offer words or use the Marketing category",
            };
        }
    }
    return { category: name };
}

module.exports = { validateTypedComponents, checkCategory, CARD_MIN, CARD_MAX };
