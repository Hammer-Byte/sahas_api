// One WhatsApp template name can exist in many languages on MSG91: one create call per language, same name.

const LANGUAGE_CODE_RE = /^[a-z]{2,3}(_[A-Z]{2})?$/;

// body.languages = [{ language: "hi", components: [...], cta_label?: "..." }, ...]
// Returns one create body per language, or { error } with a message the client can read.
function buildLanguageCreateBodies(body) {
    const languages = Array.isArray(body?.languages) ? body.languages : [];
    if (!languages.length) return { error: "Choose at least one language" };
    const seen = new Set();
    const bodies = [];
    for (const item of languages) {
        const language = String(item?.language || "").trim();
        if (!LANGUAGE_CODE_RE.test(language)) return { error: `Invalid language code: ${language || "(empty)"}` };
        if (seen.has(language)) return { error: `Language ${language} was added twice` };
        seen.add(language);
        bodies.push({
            ...body,
            languages: undefined,
            language,
            components: item.components,
            buttons: Array.isArray(item.buttons) ? item.buttons : body.buttons,
            cta_label: item.cta_label != null && item.cta_label !== "" ? item.cta_label : body.cta_label,
            offer_text: item.offer_text != null && item.offer_text !== "" ? item.offer_text : body.offer_text,
        });
    }
    return { bodies };
}

module.exports = { LANGUAGE_CODE_RE, buildLanguageCreateBodies };
